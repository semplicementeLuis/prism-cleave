import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import type { LeaderboardSubmitRequest } from '../shared/leaderboard.js';
import type { SignalMessage } from '../shared/protocol.js';
import { LeaderboardStore } from './leaderboardStore.js';
import { injectAbsoluteSocialUrls, resolvePublicOrigin } from './socialMeta.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_ROOT = fs.existsSync(path.resolve(__dirname, '../../package.json'))
  ? path.resolve(__dirname, '../..')
  : path.resolve(__dirname, '../../..');

const PORT = Number(process.env.PORT ?? 8443);
const HOST = process.env.HOST ?? '0.0.0.0';
const STATIC_DIR = path.join(PROJECT_ROOT, 'dist', 'client');
const DATA_DIR = process.env.DATA_DIR ?? path.join(PROJECT_ROOT, 'data');
const TUNNEL_URL_FILE = process.env.TUNNEL_URL_FILE ?? path.join(PROJECT_ROOT, '.tunnel-url');
const classicLeaderboard = new LeaderboardStore(DATA_DIR, 'leaderboard-classic.json');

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

function detectLanIp(): string {
  if (process.env.PUBLIC_HOST) return process.env.PUBLIC_HOST;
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
  return '127.0.0.1';
}

function readPublicHttpsUrl(): string | null {
  if (process.env.PUBLIC_URL && process.env.PUBLIC_URL.startsWith('https://')) {
    return process.env.PUBLIC_URL.replace(/\/+$/, '');
  }
  try {
    if (fs.existsSync(TUNNEL_URL_FILE)) {
      const val = fs.readFileSync(TUNNEL_URL_FILE, 'utf8').trim().replace(/\/+$/, '');
      if (val.startsWith('https://')) return val;
    }
  } catch {
    // ignore read race
  }
  return null;
}

const LAN_IP = detectLanIp();
const STARTED_AT = Date.now();

interface Room {
  id: string;
  host: WebSocket | null;
  controller: WebSocket | null;
  createdAt: number;
}

interface ClientMeta {
  roomId: string | null;
  role: 'host' | 'controller' | null;
  alive: boolean;
}

const rooms = new Map<string, Room>();
const clientMeta = new WeakMap<WebSocket, ClientMeta>();

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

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

function sendJsonHttp(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 4096): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text) as T);
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  const urlObj = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);
  const publicHttpsUrl = readPublicHttpsUrl();

  // Check if request came through Cloudflare / HTTPS reverse proxy
  const isBehindHttpsProxy =
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(req.headers['cf-connecting-ip']) ||
    Boolean(req.headers['cf-ray']);

  if (pathname === '/api/info') {
    sendJsonHttp(res, 200, {
      ok: true,
      lanIp: LAN_IP,
      port: PORT,
      publicUrl: publicHttpsUrl,
      roomsCount: rooms.size,
      uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
    });
    return;
  }

  if (pathname === '/api/leaderboard/classic') {
    if (req.method === 'GET') {
      const limitParam = Number(urlObj.searchParams.get('limit') ?? 50);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 50;
      sendJsonHttp(res, 200, classicLeaderboard.list(limit));
      return;
    }

    if (req.method === 'POST') {
      readJsonBody<LeaderboardSubmitRequest>(req)
        .then((body) => {
          const result = classicLeaderboard.add(body);
          if (!result.ok) {
            sendJsonHttp(res, 400, { error: result.error });
            return;
          }
          console.log(
            `[gyro] Classic record saved: ${result.data.entry.name} -> ${result.data.entry.score} (#${result.data.rank})`,
          );
          sendJsonHttp(res, 201, result.data);
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Invalid request';
          sendJsonHttp(res, 400, { error: message });
        });
      return;
    }

    sendJsonHttp(res, 405, { error: 'Method not allowed' });
    return;
  }

  // If user visits http://192.168.1.50:8443 directly in browser, transparently redirect
  // to the trusted HTTPS Cloudflare Tunnel URL (zero cert warnings on PC & iPhone!).
  const isPageRoute = pathname === '/' || pathname.startsWith('/controller');
  if (
    !isBehindHttpsProxy &&
    isPageRoute &&
    publicHttpsUrl &&
    urlObj.searchParams.get('local') !== '1'
  ) {
    const target = `${publicHttpsUrl}${pathname}${urlObj.search}`;
    res.writeHead(302, {
      Location: target,
      'Cache-Control': 'no-store',
    });
    res.end(`Redirecting to ${target}`);
    return;
  }

  if (!fs.existsSync(STATIC_DIR)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Frontend not built yet. Run: pnpm build');
    return;
  }

  const normalized = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(STATIC_DIR, normalized === '/' ? 'index.html' : normalized);

  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const indexHtmlPath = path.join(STATIC_DIR, 'index.html');
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = indexHtmlPath;
  }

  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const isAsset = normalized.startsWith('/assets/');
  const isOgCard = normalized === '/og-card.jpg';
  const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
  const useGzip = COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEncoding);

  const headers: Record<string, string> = {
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
      fallbackOrigin: `http://${LAN_IP}:${PORT}`,
    });
    const rawHtml = fs.readFileSync(filePath, 'utf8');
    const html = injectAbsoluteSocialUrls(rawHtml, origin);
    const body = useGzip ? zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 6 }) : Buffer.from(html, 'utf8');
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
  server,
  path: '/ws',
  perMessageDeflate: false,
  maxPayload: 64 * 1024,
});

function cleanupClient(ws: WebSocket): void {
  const meta = clientMeta.get(ws);
  if (!meta || !meta.roomId || !meta.role) return;

  const room = rooms.get(meta.roomId);
  if (!room) return;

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

  const meta: ClientMeta = { roomId: null, role: null, alive: true };
  clientMeta.set(ws, meta);

  ws.on('pong', () => {
    meta.alive = true;
  });

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      if (!meta.roomId || !meta.role) return;
      const room = rooms.get(meta.roomId);
      if (!room) return;
      const peer = meta.role === 'controller' ? room.host : room.controller;
      if (peer && peer.readyState === WebSocket.OPEN && peer.bufferedAmount < 4096) {
        peer.send(data, { binary: true });
      }
      return;
    }

    let msg: SignalMessage;
    try {
      msg = JSON.parse(data.toString('utf8')) as SignalMessage;
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid JSON message' });
      return;
    }

    switch (msg.type) {
      case 'host_create': {
        cleanupClient(ws);
        const requested = msg.roomId?.trim().toUpperCase();
        const roomId = requested && /^[A-Z0-9]{4,8}$/.test(requested) ? requested : generateRoomId();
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
        } else {
          rooms.set(roomId, { id: roomId, host: ws, controller: null, createdAt: Date.now() });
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
        const roomId = msg.roomId?.trim().toUpperCase();
        const room = roomId ? rooms.get(roomId) : undefined;
        if (!room || !room.host || room.host.readyState !== WebSocket.OPEN) {
          sendJson(ws, { type: 'error', message: `Room "${roomId ?? ''}" not found.` });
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
        const peer = meta.role === 'host' ? room.controller : room.host;
        sendJson(peer, msg);
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => cleanupClient(ws));
  ws.on('error', () => cleanupClient(ws));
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

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, HOST, () => {
  const pub = readPublicHttpsUrl();
  console.log(`[gyro] Server running on http://${LAN_IP}:${PORT} (bind ${HOST}:${PORT})`);
  if (pub) {
    console.log(`[gyro] Public HTTPS (no warnings): ${pub}`);
  }
});
