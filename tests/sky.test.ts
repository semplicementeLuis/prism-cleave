import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDust, buildFarRocks, buildRimTeeth, dustPosition, geodeGlowStrength } from '../src/client/world/sky.js';

test('geode glow is full when calm, 0.6 while playing, and breathes on a 9 s period', () => {
  const peak = (calm: boolean) => Math.max(...Array.from({ length: 90 }, (_, i) => geodeGlowStrength(i * 0.1, calm, 1)));
  assert.ok(Math.abs(peak(true) - 1) < 1e-3);
  assert.ok(Math.abs(peak(false) - 0.6) < 1e-3);
  for (const t of [0.3, 1.7, 4.2]) {
    assert.ok(Math.abs(geodeGlowStrength(t, true, 1) - geodeGlowStrength(t + 9, true, 1)) < 1e-9);
  }
  assert.ok(geodeGlowStrength(2.25, true, 1) !== geodeGlowStrength(6.75, true, 1));
});

test('reduced motion: the geode glow does not breathe', () => {
  const vals = [0, 1.3, 2.25, 5, 6.75].map((t) => geodeGlowStrength(t, true, 0));
  assert.ok(vals.every((v) => v === vals[0]));
  assert.equal(geodeGlowStrength(3, false, 0) / geodeGlowStrength(3, true, 0), 0.6);
});

test('dust: 90 motes, denser toward the bottom, static under reduced motion', () => {
  const dust = buildDust(90, 4242);
  assert.equal(dust.length, 90);
  const lower = dust.filter((d) => d.y > 0.5).length;
  assert.ok(lower >= 54, `expected most motes in the lower half, got ${lower}`);
  const bottomBand = dust.filter((d) => d.y > 0.8).length;
  const topBand = dust.filter((d) => d.y < 0.2).length;
  assert.ok(bottomBand > topBand * 2, `bottom ${bottomBand} vs top ${topBand}`);
  for (const d of dust) {
    const a = dustPosition(d, 0, 0), b = dustPosition(d, 37.5, 0);
    assert.deepEqual(a, b);
    const p = dustPosition(d, 12, 1);
    assert.ok(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y <= 1);
  }
  assert.notDeepEqual(dustPosition(dust[0], 0, 1), dustPosition(dust[0], 20, 1));
});

test('far rocks: 7 of them at depth 0.3–0.8', () => {
  const rocks = buildFarRocks(777);
  assert.equal(rocks.length, 7);
  for (const r of rocks) {
    assert.ok(r.depth >= 0.3 && r.depth <= 0.8);
    assert.ok(r.spin <= 0.035, `spin ${r.spin} rad swings the baked rims off their lights`);
  }
});

test('rim teeth follow an arc from 1.035H at the edges to 0.98H in the middle', () => {
  const teeth = buildRimTeeth(99);
  assert.ok(teeth.length > 30);
  for (const c of teeth) assert.ok(c.base >= 0.98 - 1e-9 && c.base <= 1.035 + 1e-9, `base ${c.base}`);
  const mid = teeth.reduce((a, b) => (Math.abs(b.x - 0.5) < Math.abs(a.x - 0.5) ? b : a));
  assert.ok(mid.base < 0.985);
  assert.ok(teeth[0].base > 1.02);
});
