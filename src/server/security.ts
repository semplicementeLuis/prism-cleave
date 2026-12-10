import crypto from 'node:crypto';
import type http from 'node:http';
import path from 'node:path';
import type { GameCommandAction, GameModeMsg, GamePhaseMsg, SignalMessage } from '../shared/protocol.js';

const ROOM_ID_RE = /^[A-Z0-9]{4,8}$/;
const VALID_PHASES = new Set<GamePhaseMsg>(['menu', 'playing', 'paused', 'gameover', 'lab']);
const VALID_MODES = new Set<GameModeMsg>(['classic', 'zen']);
const VALID_ACTIONS = new Set<GameCommandAction>([
  'retry',
  'back_menu',
  'start_classic',
  'start_zen',
  'toggle_pause',
]);

export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export function getClientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  const remote = req.socket?.remoteAddress;
  if (trustProxy && isLoopbackAddress(remote)) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim().slice(0, 64);
    }
    const xff = req.headers['x-forwarded-for'];
    const rawXff = Array.isArray(xff) ? xff[0] : xff;
    if (typeof rawXff === 'string') {
      const first = rawXff.split(',')[0]?.trim();
      if (first) return first.slice(0, 64);
    }
  }
  return remote ?? 'unknown';
}

export function hashIp(ip: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(ip).digest('hex').slice(0, 24);
}

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  minIntervalMs?: number;
  maxKeys?: number;
}

interface Bucket {
  timestamps: number[];
  lastAt: number;
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly minIntervalMs: number;
  private readonly maxKeys: number;
  private readonly buckets = new Map<string, Bucket>();

  constructor(opts: RateLimiterOptions) {
    this.maxRequests = Math.max(1, opts.maxRequests);
    this.windowMs = Math.max(100, opts.windowMs);
    this.minIntervalMs = Math.max(0, opts.minIntervalMs ?? 0);
    this.maxKeys = Math.max(10, opts.maxKeys ?? 10_000);
  }

  consume(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxKeys) {
        this.sweep(nowMs);
        if (this.buckets.size >= this.maxKeys) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) this.buckets.delete(oldestKey);
        }
      }
      bucket = { timestamps: [], lastAt: -Infinity };
      this.buckets.set(key, bucket);
    }

    const cutoff = nowMs - this.windowMs;
    while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
      bucket.timestamps.shift();
    }

    if (this.minIntervalMs > 0 && nowMs - bucket.lastAt < this.minIntervalMs) {
      const waitMs = this.minIntervalMs - (nowMs - bucket.lastAt);
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }

    if (bucket.timestamps.length >= this.maxRequests) {
      const oldest = bucket.timestamps[0];
      const waitMs = Math.max(1000, oldest + this.windowMs - nowMs);
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }

    bucket.timestamps.push(nowMs);
    bucket.lastAt = nowMs;
    return { allowed: true, retryAfterSec: 0 };
  }

  sweep(nowMs = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, bucket] of this.buckets) {
      if (bucket.lastAt <= cutoff) {
        this.buckets.delete(key);
      }
    }
  }

  size(): number {
    return this.buckets.size;
  }
}

export function buildSecurityHeaders(isHttps: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' ws: wss: data: blob:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  };
  if (isHttps) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

export function isAllowedOrigin(originHeader: string | undefined, allowedOrigins: Set<string>): boolean {
  if (allowedOrigins.size === 0) return true;
  if (!originHeader) return false;
  try {
    const parsed = new URL(originHeader);
    return allowedOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

export function resolveSafeStaticPath(staticDir: string, pathname: string): string | null {
  if (!pathname || pathname.includes('\0')) return null;
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const segments = rel.split(/[\\/]+/);
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.')) {
      return null;
    }
  }
  const root = path.resolve(staticDir);
  const resolved = path.resolve(root, rel);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
}

export function validateSignalMessage(raw: unknown): SignalMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  if (typeof type !== 'string') return null;

  switch (type) {
    case 'host_create': {
      if (obj.roomId === undefined) {
        return { type: 'host_create' };
      }
      if (typeof obj.roomId !== 'string') return null;
      const cleaned = obj.roomId.trim().toUpperCase();
      if (!cleaned) return { type: 'host_create' };
      if (!ROOM_ID_RE.test(cleaned)) return null;
      return { type: 'host_create', roomId: cleaned };
    }

    case 'controller_join': {
      if (typeof obj.roomId !== 'string') return null;
      const cleaned = obj.roomId.trim().toUpperCase();
      if (!ROOM_ID_RE.test(cleaned)) return null;
      return { type: 'controller_join', roomId: cleaned };
    }

    case 'rtc_offer': {
      if (typeof obj.sdp !== 'string' || obj.sdp.length === 0 || obj.sdp.length > 16_384) {
        return null;
      }
      return { type: 'rtc_offer', sdp: obj.sdp };
    }

    case 'rtc_answer': {
      if (typeof obj.sdp !== 'string' || obj.sdp.length === 0 || obj.sdp.length > 16_384) {
        return null;
      }
      return { type: 'rtc_answer', sdp: obj.sdp };
    }

    case 'rtc_ice': {
      if (obj.candidate !== undefined && obj.candidate !== null) {
        if (typeof obj.candidate !== 'object' || Array.isArray(obj.candidate)) return null;
        try {
          if (JSON.stringify(obj.candidate).length > 4_096) return null;
        } catch {
          return null;
        }
      }
      return { type: 'rtc_ice', candidate: obj.candidate ?? null };
    }

    case 'game_state': {
      if (
        typeof obj.phase !== 'string' ||
        !VALID_PHASES.has(obj.phase as GamePhaseMsg) ||
        typeof obj.mode !== 'string' ||
        !VALID_MODES.has(obj.mode as GameModeMsg) ||
        typeof obj.score !== 'number' ||
        !Number.isFinite(obj.score) ||
        obj.score < 0 ||
        obj.score > 999_999 ||
        typeof obj.best !== 'number' ||
        !Number.isFinite(obj.best) ||
        obj.best < 0 ||
        obj.best > 999_999
      ) {
        return null;
      }
      return {
        type: 'game_state',
        phase: obj.phase as GamePhaseMsg,
        mode: obj.mode as GameModeMsg,
        score: Math.floor(obj.score),
        best: Math.floor(obj.best),
      };
    }

    case 'game_command': {
      if (typeof obj.action !== 'string' || !VALID_ACTIONS.has(obj.action as GameCommandAction)) {
        return null;
      }
      return { type: 'game_command', action: obj.action as GameCommandAction };
    }

    default:
      return null;
  }
}
