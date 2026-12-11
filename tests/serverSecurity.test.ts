import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { createAppServer } from '../src/server/index.js';
import { LeaderboardStore } from '../src/server/leaderboardStore.js';
import {
  buildSecurityHeaders,
  getClientIp,
  hashIp,
  isAllowedOrigin,
  resolveSafeStaticPath,
  SlidingWindowRateLimiter,
  validateSignalMessage,
} from '../src/server/security.js';

function withTmpDir(fn: (dir: string) => void | Promise<void>): Promise<void> | void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-sec-'));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    const res = fn(dir);
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(cleanup);
    }
    cleanup();
  } catch (err) {
    cleanup();
    throw err;
  }
}

test('SQLite LeaderboardStore migrates legacy JSON, enforces plausibility & tie-breakers, and supports hot backup', () => {
  withTmpDir((dir) => {
    const legacyPath = path.join(dir, 'leaderboard-classic.json');
    fs.writeFileSync(
      legacyPath,
      JSON.stringify([
        {
          id: 'legacy-1',
          name: 'Luis',
          score: 300,
          fruitsSliced: 226,
          maxCombo: 4,
          createdAt: '2026-12-10T11:21:07.796Z',
        },
        { id: 'bad-empty', name: '   ', score: 99 },
      ]),
      'utf8',
    );

    const store = new LeaderboardStore(dir);
    assert.equal(store.healthCheck(), true);
    assert.equal(fs.existsSync(legacyPath), false);
    assert.equal(fs.existsSync(`${legacyPath}.migrated.bak`), true);

    const initial = store.list(50, 'classic');
    assert.equal(initial.totalCount, 1);
    assert.equal(initial.entries[0]?.name, 'Luis');
    assert.equal(initial.entries[0]?.score, 300);

    // Impossible score vs fruitsSliced rejected
    const cheat = store.add({ name: 'Cheater', score: 5000, fruitsSliced: 10, maxCombo: 2 });
    assert.equal(cheat.ok, false);

    // Zen mode stays isolated from Classic
    const zen = store.add({ name: 'ZenPlayer', score: 120, fruitsSliced: 100, maxCombo: 5 }, { mode: 'zen' });
    assert.equal(zen.ok, true);
    assert.equal(store.list(50, 'classic').totalCount, 1);
    assert.equal(store.list(50, 'zen').totalCount, 1);

    // Tie-breaker order: score DESC, maxCombo DESC, fruitsSliced DESC
    const rA = store.add({ name: 'Alpha', score: 300, fruitsSliced: 200, maxCombo: 6 });
    assert.equal(rA.ok, true);
    if (rA.ok) assert.equal(rA.data.rank, 1);

    // Hot VACUUM INTO backup produces valid standalone DB
    const backupPath = path.join(dir, 'backups', 'snap.db');
    store.backup(backupPath);
    assert.equal(fs.existsSync(backupPath), true);
    store.close();

    const backupStore = new LeaderboardStore(path.join(dir, 'backups'), 'snap.db');
    assert.equal(backupStore.list(50, 'classic').totalCount, 2);
    assert.equal(backupStore.list(50, 'zen').totalCount, 1);
    backupStore.close();
  });
});

test('SlidingWindowRateLimiter enforces window, minIntervalMs, sweep, and maxKeys cap', () => {
  const rl = new SlidingWindowRateLimiter({
    maxRequests: 3,
    windowMs: 1000,
    minIntervalMs: 100,
    maxKeys: 10,
  });

  assert.equal(rl.consume('ip1', 1000).allowed, true);
  // Too soon (< 100ms minInterval)
  assert.equal(rl.consume('ip1', 1050).allowed, false);
  assert.equal(rl.consume('ip1', 1100).allowed, true);
  assert.equal(rl.consume('ip1', 1200).allowed, true);
  // 4th request inside 1000ms window blocked
  const blocked = rl.consume('ip1', 1350);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Window slides past 1000ms
  assert.equal(rl.consume('ip1', 2100).allowed, true);

  // Sweep removes expired buckets
  rl.sweep(5000);
  assert.equal(rl.size(), 0);

  // maxKeys cap evicts oldest
  for (let i = 0; i < 15; i++) {
    rl.consume(`k${i}`, 6000 + i);
  }
  assert.ok(rl.size() <= 10);
});

test('security helpers: getClientIp, hashIp, isAllowedOrigin, resolveSafeStaticPath, validateSignalMessage, headers', () => {
  const makeReq = (remoteAddress: string, headers: Record<string, string>) =>
    ({ socket: { remoteAddress }, headers }) as unknown as http.IncomingMessage;

  // Rejects spoofed CF-Connecting-IP from non-loopback socket
  assert.equal(
    getClientIp(makeReq('203.0.113.5', { 'cf-connecting-ip': '1.2.3.4' }), true),
    '203.0.113.5',
  );
  // Trusts CF-Connecting-IP from loopback when trustProxy=true
  assert.equal(
    getClientIp(makeReq('127.0.0.1', { 'cf-connecting-ip': '198.51.100.22' }), true),
    '198.51.100.22',
  );
  assert.equal(
    getClientIp(makeReq('::ffff:127.0.0.1', { 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }), true),
    '198.51.100.1',
  );

  // hashIp deterministic & non-reversible length
  const h1 = hashIp('198.51.100.22', 'secret-salt');
  const h2 = hashIp('198.51.100.22', 'secret-salt');
  const h3 = hashIp('198.51.100.23', 'secret-salt');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(h1.length, 24);

  // Origin allowlist
  const allowed = new Set(['https://prism.example.com']);
  assert.equal(isAllowedOrigin('https://prism.example.com', allowed), true);
  assert.equal(isAllowedOrigin('https://evil.example.com', allowed), false);
  assert.equal(isAllowedOrigin(undefined, allowed), false);
  assert.equal(isAllowedOrigin(undefined, new Set()), true);

  // Static path traversal & dotfiles
  assert.ok(resolveSafeStaticPath('/app/dist/client', '/assets/index.js'));
  assert.equal(resolveSafeStaticPath('/app/dist/client', '/.env'), null);
  assert.equal(resolveSafeStaticPath('/app/dist/client', '/.git/config'), null);
  assert.equal(resolveSafeStaticPath('/app/dist/client', '/../../etc/passwd'), null);
  assert.equal(resolveSafeStaticPath('/app/dist/client', '/foo\0bar'), null);

  // Signal validation
  assert.deepEqual(validateSignalMessage({ type: 'host_create', roomId: ' ab12 ' }), {
    type: 'host_create',
    roomId: 'AB12',
  });
  assert.equal(validateSignalMessage({ type: 'controller_join', roomId: 'BAD!' }), null);
  assert.equal(validateSignalMessage({ type: 'room_created', roomId: 'ABCD' }), null);
  assert.equal(validateSignalMessage({ type: 'game_command', action: 'drop_table' }), null);
  assert.deepEqual(validateSignalMessage({ type: 'game_command', action: 'start_classic' }), {
    type: 'game_command',
    action: 'start_classic',
  });

  // Security headers
  const httpHeaders = buildSecurityHeaders(false);
  assert.equal(httpHeaders['X-Frame-Options'], 'DENY');
  assert.equal(httpHeaders['X-Content-Type-Options'], 'nosniff');
  assert.ok(httpHeaders['Content-Security-Policy']?.includes("frame-ancestors 'none'"));
  assert.equal(httpHeaders['Strict-Transport-Security'], undefined);
  const httpsHeaders = buildSecurityHeaders(true);
  assert.ok(httpsHeaders['Strict-Transport-Security']?.includes('max-age=31536000'));
});

test('live HTTP & WebSocket integration: security headers, /api/health, no LAN leak on /api/info, rate limit, WS Origin & frame cap', async () => {
  await withTmpDir(async (dir) => {
    const staticDir = path.join(dir, 'static');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body>ok</body></html>', 'utf8');

    const handle = await createAppServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: path.join(dir, 'data'),
      staticDir,
      publicUrl: 'https://prism.example.com',
      allowedOrigins: ['https://prism.example.com'],
      leaderboardPostLimit: 2,
      leaderboardPostMinIntervalMs: 0,
      trustProxy: true,
    });

    try {
      const base = `http://127.0.0.1:${handle.port}`;

      // 1. /api/health & security headers
      const healthRes = await fetch(`${base}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      const healthJson = (await healthRes.json()) as { ok: boolean; db: string };
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.db, 'ok');

      // 2. /api/info omits lanIp, port, roomsCount
      const infoRes = await fetch(`${base}/api/info`);
      assert.equal(infoRes.status, 200);
      const infoJson = (await infoRes.json()) as Record<string, unknown>;
      assert.equal(infoJson.ok, true);
      assert.equal(infoJson.publicUrl, 'https://prism.example.com');
      assert.equal('lanIp' in infoJson, false);
      assert.equal('port' in infoJson, false);
      assert.equal('roomsCount' in infoJson, false);

      // 3. Dotfile blocked (403)
      const envRes = await fetch(`${base}/.env`);
      assert.equal(envRes.status, 403);

      // 3b. Plain HTTP via proxy (cf-ray + x-forwarded-proto: http) redirects 301 to HTTPS without HSTS
      const httpViaProxy = await fetch(`${base}/controller?room=ABCD`, {
        headers: { 'cf-ray': 'test-ray', 'x-forwarded-proto': 'http' },
        redirect: 'manual',
      });
      assert.equal(httpViaProxy.status, 301);
      assert.equal(httpViaProxy.headers.get('location'), 'https://prism.example.com/controller?room=ABCD');
      assert.equal(httpViaProxy.headers.get('strict-transport-security'), null);

      const httpsViaProxy = await fetch(`${base}/controller?room=ABCD`, {
        headers: { 'cf-ray': 'test-ray', 'x-forwarded-proto': 'https' },
      });
      assert.equal(httpsViaProxy.status, 200);
      assert.ok(httpsViaProxy.headers.get('strict-transport-security')?.includes('max-age=31536000'));

      // 4. Leaderboard POST requires application/json & enforces rate limit (429)
      const badCtRes = await fetch(`${base}/api/leaderboard/classic`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: '{}',
      });
      assert.equal(badCtRes.status, 415);

      for (let i = 0; i < 2; i++) {
        const okPost = await fetch(`${base}/api/leaderboard/classic`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: `Player${i}`, score: 50 + i, fruitsSliced: 40, maxCombo: 3 }),
        });
        assert.equal(okPost.status, 201);
      }
      const limitedPost = await fetch(`${base}/api/leaderboard/classic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Player2', score: 60, fruitsSliced: 45, maxCombo: 3 }),
      });
      assert.equal(limitedPost.status, 429);
      assert.ok(limitedPost.headers.get('retry-after'));

      // 5. WebSocket rejects bad Origin with 403
      await new Promise<void>((resolve, reject) => {
        const wsBad = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
          headers: { Origin: 'https://evil.example.com' },
        });
        wsBad.on('unexpected-response', (_req, res) => {
          assert.equal(res.statusCode, 403);
          res.resume();
          resolve();
        });
        wsBad.on('open', () => {
          wsBad.close();
          reject(new Error('Expected 403 on disallowed Origin'));
        });
        wsBad.on('error', () => {
          // handled via unexpected-response
        });
      });

      // 6. WebSocket with valid Origin works and rejects oversized binary frame (>64 B)
      await new Promise<void>((resolve, reject) => {
        const wsOk = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
          headers: { Origin: 'https://prism.example.com' },
        });
        wsOk.on('open', () => {
          wsOk.send(JSON.stringify({ type: 'host_create' }));
        });
        wsOk.on('message', (data, isBinary) => {
          if (!isBinary) {
            const msg = JSON.parse(data.toString('utf8')) as { type: string; roomId?: string };
            if (msg.type === 'room_created') {
              assert.ok(msg.roomId && /^[A-Z0-9]{4,8}$/.test(msg.roomId));
              wsOk.send(Buffer.alloc(128), { binary: true });
            }
          }
        });
        wsOk.on('close', (code) => {
          assert.equal(code, 1009);
          resolve();
        });
        wsOk.on('error', reject);
      });
    } finally {
      await handle.close();
    }
  });
});
