import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32, valueNoise2D } from '../src/client/world/random.js';
import { roughOutline } from '../src/client/world/rockShape.js';

test('mulberry32 is deterministic per seed and stays in [0,1)', () => {
  const a = mulberry32(7), b = mulberry32(7), c = mulberry32(8);
  const xs = Array.from({ length: 50 }, a);
  assert.deepEqual(xs, Array.from({ length: 50 }, b));
  assert.notDeepEqual(xs, Array.from({ length: 50 }, c));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});
test('valueNoise2D is smooth and bounded', () => {
  const n = valueNoise2D(3);
  for (let i = 0; i < 200; i++) { const v = n(i * 0.37, i * 0.11); assert.ok(v >= 0 && v <= 1); }
  assert.ok(Math.abs(n(1.0, 1.0) - n(1.001, 1.0)) < 0.01);
});
test('roughOutline is deterministic and stays within jag of the box', () => {
  const spec = { cx: 200, cy: 60, w: 360, h: 96, seed: 5, jag: 0.05, points: 34 };
  const p = roughOutline(spec);
  assert.equal(p.length, 34);
  assert.deepEqual(p, roughOutline(spec));
  for (const [x, y] of p) {
    assert.ok(Math.abs(x - 200) <= 180 * 1.05 + 1e-9);
    assert.ok(Math.abs(y - 60) <= 48 * 1.05 + 1e-9);
  }
});
