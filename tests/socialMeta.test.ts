import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { injectAbsoluteSocialUrls, resolvePublicOrigin } from '../src/server/socialMeta.js';

test('resolvePublicOrigin handles HTTPS reverse proxy, forwarded host, tunnel fallback, and invalid headers', () => {
  assert.equal(
    resolvePublicOrigin({
      hostHeader: 'example.trycloudflare.com',
      isBehindHttpsProxy: true,
      publicHttpsUrl: null,
      fallbackOrigin: 'http://192.168.1.50:8443',
    }),
    'https://example.trycloudflare.com',
  );

  assert.equal(
    resolvePublicOrigin({
      hostHeader: '127.0.0.1:8443',
      forwardedHostHeader: 'custom.example.com, proxy.internal',
      isBehindHttpsProxy: true,
      publicHttpsUrl: 'https://fallback.trycloudflare.com',
      fallbackOrigin: 'http://192.168.1.50:8443',
    }),
    'https://custom.example.com',
  );

  assert.equal(
    resolvePublicOrigin({
      hostHeader: '192.168.1.50:8443',
      isBehindHttpsProxy: false,
      publicHttpsUrl: 'https://tunnel.trycloudflare.com/',
      fallbackOrigin: 'http://192.168.1.50:8443',
    }),
    'https://tunnel.trycloudflare.com',
  );

  assert.equal(
    resolvePublicOrigin({
      hostHeader: 'evil.com" onclick="alert(1)',
      isBehindHttpsProxy: true,
      publicHttpsUrl: null,
      fallbackOrigin: 'http://192.168.1.50:8443',
    }),
    'http://192.168.1.50:8443',
  );
});

test('index.html has Twitter Card and Open Graph meta tags and injectAbsoluteSocialUrls makes URLs absolute', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

  assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"\s*\/>/);
  assert.match(html, /<meta\s+name="twitter:title"\s+content="PRISM CLEAVE — Crystal Motion Arcade"\s*\/>/);
  assert.match(html, /<meta[\s\S]*?name="twitter:description"/);
  assert.match(html, /<meta\s+name="twitter:image"\s+content="\/og-card\.jpg"\s*\/>/);
  assert.match(html, /<meta\s+property="og:image:width"\s+content="1200"\s*\/>/);
  assert.match(html, /<meta\s+property="og:image:height"\s+content="630"\s*\/>/);

  const rewritten = injectAbsoluteSocialUrls(html, 'https://demo.trycloudflare.com/');
  assert.ok(rewritten.includes('property="og:url" content="https://demo.trycloudflare.com/"'));
  assert.ok(rewritten.includes('property="og:image" content="https://demo.trycloudflare.com/og-card.jpg"'));
  assert.ok(rewritten.includes('name="twitter:image" content="https://demo.trycloudflare.com/og-card.jpg"'));
  assert.ok(!rewritten.includes('content="/og-card.jpg"'));
});

test('public/og-card.jpg and public/robots.txt exist and are valid', () => {
  const cardPath = path.resolve(process.cwd(), 'public/og-card.jpg');
  assert.ok(fs.existsSync(cardPath), 'missing public/og-card.jpg');
  const buf = fs.readFileSync(cardPath);
  assert.ok(buf.length > 10_000 && buf.length < 5 * 1024 * 1024, `unexpected og-card size: ${buf.length}`);
  assert.equal(buf[0], 0xff);
  assert.equal(buf[1], 0xd8);
  assert.equal(buf[2], 0xff);

  const robotsPath = path.resolve(process.cwd(), 'public/robots.txt');
  assert.ok(fs.existsSync(robotsPath), 'missing public/robots.txt');
  const robots = fs.readFileSync(robotsPath, 'utf8');
  assert.match(robots, /User-agent:\s*\*/);
  assert.match(robots, /Allow:\s*\//);
});
