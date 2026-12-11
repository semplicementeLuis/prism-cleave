import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import type { LeaderboardSubmitRequest } from '../shared/leaderboard.js';
import type { SignalMessage } from '../shared/protocol.js';
import { LeaderboardStore, type LeaderboardMode } from './leaderboardStore.js';
import {
  buildSecurityHeaders,
  getClientIp,
  hashIp,
  isAllowedOrigin,
  resolveSafeStaticPath,
  SlidingWindowRateLimiter,
  validateSignalMessage,
} from './security.js';
import { injectAbsoluteSocialUrls, resolvePublicOrigin } from './socialMeta.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_ROOT = fs.existsSync(path.resolve(__dirname, '../../package.json'))
  ? path.resolve(__dirname, '../..')
  : path.resolve(__dirname, '../../..');

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.glb', '.gltf', '.txt']);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

const MAX_ROOMS = 200;
const ROOM_IDLE_TTL_MS = 15 * 60_000;
const MAX_SOCKETS_PER_IP = 6;
const MAX_WS_BINARY_BYTES = 64;
const MAX_WS_BINARY_PER_SEC = 180;
const MAX_WS_JSON_PER_SEC = 30;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  staticDir: string;
  tunnelUrlFile: string;
  publicUrl?: string | null;
  trustProxy: boolean;
  ipHashSalt?: string;
  allowedOrigins?: string[];
  leaderboardPostLimit?: number;
  leaderboardPostMinIntervalMs?: number;
  apiReadLimit?: number;
  wsUpgradeLimit?: number;
}

export interface AppServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  leaderboard: LeaderboardStore;
  port: number;
  close: () => Promise<void>;
}

interface Room {
  id: string;
  host: WebSocket | null;
  controller: WebSocket | null;
  createdAt: number;
  lastActivityAt: number;
}

interface ClientMeta {
  roomId: string | null;
  role: 'host' | 'controller' | null;
  alive: boolean;
  ip: string;
  binWindowMs: number;
  binCount: number;
  jsonWindowMs: number;
  jsonCount: number;
}

function detectLanIp(): string {
  if (process.env.PUBLIC_HOST) return process.env.PUBLIC_HOST;
  if (process.env.NODE_ENV === 'production') return '127.0.0.1';
  try {
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      const entries = ifaces[name];
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('100.')) {
          return entry.address;
        }
      }
    }
  } catch {
    // Restricted sandboxes (e.g. systemd RestrictAddressFamilies without AF_NETLINK)
  }
  return '127.0.0.1';
}

function readTunnelFileUrl(tunnelUrlFile: string): string | null {
  try {
    if (fs.existsSync(tunnelUrlFile)) {
      const val = fs.readFileSync(tunnelUrlFile, 'utf8').trim().replace(/\/+$/, '');
      if (val.startsWith('https://')) return val;
    }
  } catch {
    // ignore read race
  }
  return null;
}

function resolveOrCreateSalt(dataDir: string, explicitSalt?: string): string {
  if (explicitSalt && explicitSalt.length >= 16) return explicitSalt;
  const saltPath = path.join(dataDir, '.salt');
  try {
    if (fs.existsSync(saltPath)) {
      const existing = fs.readFileSync(saltPath, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
  } catch {
    // fall through to regenerate
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(saltPath, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // non-fatal in ephemeral environments
  }
  return generated;
}

function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 2048, timeoutMs = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new Error('Request timeout'));
    }, timeoutMs);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        finish(() => reject(new Error('Payload too large')));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      finish(() => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(JSON.parse(text) as T);
        } catch {
          reject(new Error('Invalid JSON'));
        }
      });
    });

    req.on('error', (err) => finish(() => reject(err)));
  });
}

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // ignore socket write errors
  }
  socket.destroy();
}

export async function createAppServer(partialConfig: Partial<ServerConfig> = {}): Promise<AppServerHandle> {
  const isProd = process.env.NODE_ENV === 'production';
  const port = partialConfig.port ?? Number(process.env.PORT ?? 8443);
  const host = partialConfig.host ?? process.env.HOST ?? (isProd ? '127.0.0.1' : '0.0.0.0');
  const dataDir = partialConfig.dataDir ?? process.env.DATA_DIR ?? path.join(PROJECT_ROOT, 'data');
  const staticDir = partialConfig.staticDir ?? path.join(PROJECT_ROOT, 'dist', 'client');
  const tunnelUrlFile =
    partialConfig.tunnelUrlFile ?? process.env.TUNNEL_URL_FILE ?? path.join(PROJECT_ROOT, '.tunnel-url');
  const trustProxy = partialConfig.trustProxy ?? process.env.TRUST_PROXY !== '0';

  const envPublicUrl =
    process.env.PUBLIC_URL && process.env.PUBLIC_URL.startsWith('https://')
      ? process.env.PUBLIC_URL.replace(/\/+$/, '')
      : null;
  const configuredPublicUrl =
    partialConfig.publicUrl !== undefined
      ? partialConfig.publicUrl?.replace(/\/+$/, '') ?? null
      : envPublicUrl;

  const allowedOrigins = new Set<string>(partialConfig.allowedOrigins ?? []);
  if (configuredPublicUrl && allowedOrigins.size === 0) {
    try {
      allowedOrigins.add(new URL(configuredPublicUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }

  const readPublicHttpsUrl = (): string | null => {
    if (configuredPublicUrl) return configuredPublicUrl;
    if (partialConfig.publicUrl === null) return null;
    return readTunnelFileUrl(tunnelUrlFile);
  };

  const ipHashSalt = resolveOrCreateSalt(dataDir, partialConfig.ipHashSalt ?? process.env.IP_HASH_SALT);
  const leaderboard = new LeaderboardStore(dataDir);
  const fallbackLanIp = detectLanIp();
  const startedAt = Date.now();

  const apiReadLimiter = new SlidingWindowRateLimiter({
    maxRequests: partialConfig.apiReadLimit ?? 60,
    windowMs: 60_000,
  });
  const leaderboardPostLimiter = new SlidingWindowRateLimiter({
    maxRequests: partialConfig.leaderboardPostLimit ?? 5,
    windowMs: 10 * 60_000,
    minIntervalMs: partialConfig.leaderboardPostMinIntervalMs ?? 15_000,
  });
  const wsUpgradeLimiter = new SlidingWindowRateLimiter({
    maxRequests: partialConfig.wsUpgradeLimit ?? 20,
    windowMs: 60_000,
  });

  const rooms = new Map<string, Room>();
  const clientMeta = new WeakMap<WebSocket, ClientMeta>();
  const activeSocketsByIp = new Map<string, number>();

  function generateRoomId(): string {
    for (let attempt = 0; attempt < 32; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function sendJson(ws: WebSocket | null, msg: SignalMessage): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(msg));
  }

  function sendJsonHttp(
    res: http.ServerResponse,
    status: number,
    body: unknown,
    isHttps: boolean,
    extraHeaders: Record<string, string> = {},
  ): void {
    res.writeHead(status, {
      ...buildSecurityHeaders(isHttps),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(JSON.stringify(body));
  }

  function sendTextHttp(
    res: http.ServerResponse,
    status: number,
    text: string,
    isHttps: boolean,
    extraHeaders: Record<string, string> = {},
  ): void {
    res.writeHead(status, {
      ...buildSecurityHeaders(isHttps),
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(text);
  }

  function handleLeaderboardRoute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    urlObj: URL,
    mode: LeaderboardMode,
    clientIp: string,
    isHttps: boolean,
  ): void {
    if (req.method === 'GET') {
      const rl = apiReadLimiter.consume(clientIp);
      if (!rl.allowed) {
        sendJsonHttp(
          res,
          429,
          { error: 'Too many requests' },
          isHttps,
          { 'Retry-After': String(rl.retryAfterSec) },
        );
        return;
      }
      const limitParam = Number(urlObj.searchParams.get('limit') ?? 50);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 50;
      sendJsonHttp(res, 200, leaderboard.list(limit, mode), isHttps);
      return;
    }

    if (req.method === 'POST') {
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        sendJsonHttp(res, 415, { error: 'Content-Type must be application/json' }, isHttps);
        return;
      }

      const rl = leaderboardPostLimiter.consume(clientIp);
      if (!rl.allowed) {
        sendJsonHttp(
          res,
          429,
          { error: 'Too many score submissions. Please wait a moment.' },
          isHttps,
          { 'Retry-After': String(rl.retryAfterSec) },
        );
        return;
      }

      readJsonBody<LeaderboardSubmitRequest>(req, 2048, 10_000)
        .then((body) => {
          const result = leaderboard.add(body, {
            mode,
            ipHash: hashIp(clientIp, ipHashSalt),
          });
          if (!result.ok) {
            sendJsonHttp(res, 400, { error: result.error }, isHttps);
            return;
          }
          console.log(
            `[gyro] ${mode} record saved: ${result.data.entry.name} -> ${result.data.entry.score} (#${result.data.rank})`,
          );
          sendJsonHttp(res, 201, result.data, isHttps);
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Invalid request';
          sendJsonHttp(res, 400, { error: message }, isHttps);
        });
      return;
    }

    sendJsonHttp(res, 405, { error: 'Method not allowed' }, isHttps);
  }

  function handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    let urlObj: URL;
    try {
      urlObj = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendTextHttp(res, 400, 'Bad request', false);
      return;
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(urlObj.pathname);
    } catch {
      sendTextHttp(res, 400, 'Bad request', false);
      return;
    }

    const publicHttpsUrl = readPublicHttpsUrl();
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    const cfVisitor = String(req.headers['cf-visitor'] ?? '');
    const isBehindHttpsProxy =
      forwardedProto === 'https' ||
      (forwardedProto !== 'http' && cfVisitor.includes('"https"'));
    const clientIp = getClientIp(req, trustProxy);

    if (pathname === '/api/health') {
      const dbOk = leaderboard.healthCheck();
      sendJsonHttp(
        res,
        dbOk ? 200 : 503,
        {
          ok: dbOk,
          db: dbOk ? 'ok' : 'error',
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        },
        isBehindHttpsProxy,
      );
      return;
    }

    if (pathname === '/api/info') {
      const rl = apiReadLimiter.consume(clientIp);
      if (!rl.allowed) {
        sendJsonHttp(
          res,
          429,
          { error: 'Too many requests' },
          isBehindHttpsProxy,
          { 'Retry-After': String(rl.retryAfterSec) },
        );
        return;
      }
      sendJsonHttp(
        res,
        200,
        {
          ok: true,
          publicUrl: publicHttpsUrl,
        },
        isBehindHttpsProxy,
      );
      return;
    }

    if (pathname === '/api/leaderboard/classic') {
      handleLeaderboardRoute(req, res, urlObj, 'classic', clientIp, isBehindHttpsProxy);
      return;
    }

    if (pathname === '/api/leaderboard/zen') {
      handleLeaderboardRoute(req, res, urlObj, 'zen', clientIp, isBehindHttpsProxy);
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJsonHttp(res, 404, { error: 'Not found' }, isBehindHttpsProxy);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendTextHttp(res, 405, 'Method not allowed', isBehindHttpsProxy);
      return;
    }

    const safeFilePath = resolveSafeStaticPath(staticDir, pathname);
    if (!safeFilePath) {
      sendTextHttp(res, 403, 'Forbidden', isBehindHttpsProxy);
      return;
    }

    if (
      !isBehindHttpsProxy &&
      publicHttpsUrl &&
      urlObj.searchParams.get('local') !== '1'
    ) {
      const target = `${publicHttpsUrl}${pathname}${urlObj.search}`;
      res.writeHead(301, {
        ...buildSecurityHeaders(false),
        Location: target,
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : `Redirecting to ${target}`);
      return;
    }

    if (!fs.existsSync(staticDir)) {
      sendTextHttp(res, 503, 'Frontend not built yet. Run: pnpm build', isBehindHttpsProxy);
      return;
    }

    const indexHtmlPath = path.join(path.resolve(staticDir), 'index.html');
    let filePath = safeFilePath;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = indexHtmlPath;
    }

    const ext = path.extname(filePath);
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const isAsset = pathname.startsWith('/assets/');
    const isOgCard = pathname === '/og-card.jpg';
    const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
    const useGzip = COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEncoding);

    const headers: Record<string, string> = {
      ...buildSecurityHeaders(isBehindHttpsProxy),
      'Content-Type': contentType,
      'Cache-Control': isAsset
        ? 'public, max-age=31536000, immutable'
        : isOgCard
          ? 'public, max-age=3600'
          : 'no-cache',
    };
    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }

    if (filePath === indexHtmlPath) {
      const forwardedHost = Array.isArray(req.headers['x-forwarded-host'])
        ? req.headers['x-forwarded-host'][0]
        : req.headers['x-forwarded-host'];
      const origin = resolvePublicOrigin({
        hostHeader: req.headers.host,
        forwardedHostHeader: forwardedHost,
        isBehindHttpsProxy,
        publicHttpsUrl,
        fallbackOrigin: `http://${fallbackLanIp}:${port}`,
      });
      const rawHtml = fs.readFileSync(filePath, 'utf8');
      const html = injectAbsoluteSocialUrls(rawHtml, origin);
      const body = useGzip
        ? zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 6 })
        : Buffer.from(html, 'utf8');
      headers['Content-Length'] = String(body.length);
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (req.method === 'HEAD') {
      if (!useGzip) {
        headers['Content-Length'] = String(fs.statSync(filePath).size);
      }
      res.writeHead(200, headers);
      res.end();
      return;
    }

    res.writeHead(200, headers);
    const stream = fs.createReadStream(filePath);
    if (useGzip) {
      stream.pipe(zlib.createGzip({ level: 6 })).pipe(res);
    } else {
      stream.pipe(res);
    }
  }

  const server = http.createServer(handleHttpRequest);

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 24 * 1024,
  });

  server.on('upgrade', (req, socket, head) => {
    let urlObj: URL;
    try {
      urlObj = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (urlObj.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    if (!isAllowedOrigin(req.headers.origin, allowedOrigins)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const clientIp = getClientIp(req, trustProxy);
    const rl = wsUpgradeLimiter.consume(clientIp);
    const currentCount = activeSocketsByIp.get(clientIp) ?? 0;
    if (!rl.allowed || currentCount >= MAX_SOCKETS_PER_IP) {
      rejectUpgrade(socket, 429, 'Too Many Requests');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  function cleanupClient(ws: WebSocket): void {
    const meta = clientMeta.get(ws);
    if (!meta || !meta.roomId || !meta.role) return;

    const room = rooms.get(meta.roomId);
    if (!room) {
      meta.roomId = null;
      meta.role = null;
      return;
    }

    if (meta.role === 'host' && room.host === ws) {
      room.host = null;
      sendJson(room.controller, { type: 'peer_disconnected', role: 'host' });
    } else if (meta.role === 'controller' && room.controller === ws) {
      room.controller = null;
      sendJson(room.host, { type: 'peer_disconnected', role: 'controller' });
    }

    if (!room.host && !room.controller) {
      rooms.delete(meta.roomId);
    }

    meta.roomId = null;
    meta.role = null;
  }

  wss.on('connection', (ws, req) => {
    if (req.socket && typeof req.socket.setNoDelay === 'function') {
      req.socket.setNoDelay(true);
    }

    const clientIp = getClientIp(req, trustProxy);
    activeSocketsByIp.set(clientIp, (activeSocketsByIp.get(clientIp) ?? 0) + 1);

    const nowInit = Date.now();
    const meta: ClientMeta = {
      roomId: null,
      role: null,
      alive: true,
      ip: clientIp,
      binWindowMs: nowInit,
      binCount: 0,
      jsonWindowMs: nowInit,
      jsonCount: 0,
    };
    clientMeta.set(ws, meta);

    let releasedSocketCount = false;
    const releaseIpSocket = () => {
      if (releasedSocketCount) return;
      releasedSocketCount = true;
      const cur = activeSocketsByIp.get(meta.ip) ?? 0;
      if (cur <= 1) activeSocketsByIp.delete(meta.ip);
      else activeSocketsByIp.set(meta.ip, cur - 1);
    };

    ws.on('pong', () => {
      meta.alive = true;
    });

    ws.on('message', (data, isBinary) => {
      const now = Date.now();
      if (isBinary) {
        const byteLen = Buffer.isBuffer(data)
          ? data.byteLength
          : Array.isArray(data)
            ? data.reduce((s, b) => s + b.byteLength, 0)
            : (data as ArrayBuffer).byteLength;
        if (byteLen > MAX_WS_BINARY_BYTES) {
          ws.close(1009, 'Binary frame too large');
          return;
        }
        if (now - meta.binWindowMs >= 1000) {
          meta.binWindowMs = now;
          meta.binCount = 0;
        }
        if (++meta.binCount > MAX_WS_BINARY_PER_SEC) {
          return;
        }
        if (!meta.roomId || !meta.role) return;
        const room = rooms.get(meta.roomId);
        if (!room) return;
        room.lastActivityAt = now;
        const peer = meta.role === 'controller' ? room.host : room.controller;
        if (peer && peer.readyState === WebSocket.OPEN && peer.bufferedAmount < 4096) {
          peer.send(data, { binary: true });
        }
        return;
      }

      if (now - meta.jsonWindowMs >= 1000) {
        meta.jsonWindowMs = now;
        meta.jsonCount = 0;
      }
      if (++meta.jsonCount > MAX_WS_JSON_PER_SEC) {
        sendJson(ws, { type: 'error', message: 'Rate limit exceeded' });
        return;
      }

      let rawParsed: unknown;
      try {
        rawParsed = JSON.parse(data.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid JSON message' });
        return;
      }

      const msg = validateSignalMessage(rawParsed);
      if (!msg) {
        sendJson(ws, { type: 'error', message: 'Invalid signal message' });
        return;
      }

      switch (msg.type) {
        case 'host_create': {
          cleanupClient(ws);
          const requested = msg.roomId;
          const roomId = requested ?? generateRoomId();
          const existing = rooms.get(roomId);
          if (existing) {
            if (existing.host && existing.host !== ws) {
              try {
                existing.host.close(1000, 'Replaced by new host');
              } catch {
                // ignore
              }
            }
            existing.host = ws;
            existing.lastActivityAt = now;
          } else {
            if (rooms.size >= MAX_ROOMS) {
              sendJson(ws, { type: 'error', message: 'Server room capacity reached.' });
              return;
            }
            rooms.set(roomId, {
              id: roomId,
              host: ws,
              controller: null,
              createdAt: now,
              lastActivityAt: now,
            });
          }
          meta.roomId = roomId;
          meta.role = 'host';
          console.log(`[gyro] Host room created: ${roomId}`);
          sendJson(ws, { type: 'room_created', roomId });
          const room = rooms.get(roomId)!;
          if (room.controller && room.controller.readyState === WebSocket.OPEN) {
            sendJson(ws, { type: 'peer_connected', role: 'controller' });
            sendJson(room.controller, { type: 'peer_connected', role: 'host' });
          }
          break;
        }

        case 'controller_join': {
          cleanupClient(ws);
          const roomId = msg.roomId;
          const room = rooms.get(roomId);
          if (!room || !room.host || room.host.readyState !== WebSocket.OPEN) {
            sendJson(ws, { type: 'error', message: `Room "${roomId}" not found.` });
            return;
          }
          if (room.controller && room.controller !== ws) {
            try {
              room.controller.close(1000, 'Replaced by new controller');
            } catch {
              // ignore
            }
          }
          room.controller = ws;
          room.lastActivityAt = now;
          meta.roomId = roomId;
          meta.role = 'controller';
          console.log(`[gyro] Controller joined room: ${roomId}`);
          sendJson(ws, { type: 'room_joined', roomId });
          sendJson(ws, { type: 'peer_connected', role: 'host' });
          sendJson(room.host, { type: 'peer_connected', role: 'controller' });
          break;
        }

        case 'rtc_offer':
        case 'rtc_answer':
        case 'rtc_ice':
        case 'game_state':
        case 'game_command': {
          if (!meta.roomId || !meta.role) return;
          const room = rooms.get(meta.roomId);
          if (!room) return;
          room.lastActivityAt = now;
          const peer = meta.role === 'host' ? room.controller : room.host;
          sendJson(peer, msg);
          break;
        }

        default:
          break;
      }
    });

    ws.on('close', () => {
      cleanupClient(ws);
      releaseIpSocket();
    });
    ws.on('error', () => {
      cleanupClient(ws);
      releaseIpSocket();
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const meta = clientMeta.get(ws);
      if (!meta) continue;
      if (!meta.alive) {
        ws.terminate();
        continue;
      }
      meta.alive = false;
      ws.ping();
    }
  }, 25_000);

  const maintenanceTimer = setInterval(() => {
    const now = Date.now();
    apiReadLimiter.sweep(now);
    leaderboardPostLimiter.sweep(now);
    wsUpgradeLimiter.sweep(now);

    for (const [roomId, room] of rooms) {
      if (now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
        for (const ws of [room.host, room.controller]) {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.close(1000, 'Room expired due to inactivity');
            } catch {
              // ignore
            }
          }
        }
        rooms.delete(roomId);
      }
    }
  }, 60_000);

  wss.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(maintenanceTimer);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closing) return closing;
    closing = new Promise<void>((resolve) => {
      clearInterval(heartbeat);
      clearInterval(maintenanceTimer);
      for (const ws of wss.clients) {
        try {
          ws.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
      }
      wss.close(() => {
        server.close(() => {
          leaderboard.close();
          resolve();
        });
      });
    });
    return closing;
  };

  return {
    server,
    wss,
    leaderboard,
    port: actualPort,
    close,
  };
}

const entryArg = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entryArg && __filename === entryArg) {
  createAppServer()
    .then((handle) => {
      const address = handle.server.address();
      const boundHost = typeof address === 'object' && address ? address.address : '127.0.0.1';
      console.log(`[gyro] Server listening on http://${boundHost}:${handle.port}`);
      const pub = process.env.PUBLIC_URL?.trim();
      if (pub) {
        console.log(`[gyro] Public origin: ${pub}`);
      }

      const shutdown = (sig: string) => {
        console.log(`[gyro] Received ${sig}, shutting down cleanly...`);
        void handle.close().then(() => process.exit(0));
      };
      process.once('SIGTERM', () => shutdown('SIGTERM'));
      process.once('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('[gyro] Failed to start server:', err);
      process.exit(1);
    });
}
