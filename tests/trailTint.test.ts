import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BLADE_CORE,
  BLADE_GLOW,
  EMPTY_TRAIL_TINT,
  stepTrailTint,
  strokeLiveFrom,
  trailTintAt,
} from '../src/client/games/fruitNinja/trailTint.js';
import { COMBO_SLICE_COLOR, type TrailPoint, type WorldEvent } from '../src/client/games/fruitNinja/types.js';

const slice = (color: string): WorldEvent => ({ type: 'slice', x: 10, y: 10, color, points: 1 });
const pt = (timeMs: number, slashing = true): TrailPoint => ({ x: timeMs, y: 0, timeMs, slashing, speed: 1 });

test('blade colours are the spec §4.5 cold white and pale-blue glow', () => {
  assert.equal(BLADE_CORE, '#e9efff');
  assert.equal(BLADE_GLOW, 'rgba(160,200,255,0.9)');
});

test('a stroke with no hit stays untinted', () => {
  let s = EMPTY_TRAIL_TINT;
  s = stepTrailTint(s, true, [], 100);
  s = stepTrailTint(s, true, [], 116);
  assert.equal(trailTintAt(s, 100), null);
  assert.equal(trailTintAt(s, 116), null);
});

test('after a hit, only the points from the hit on take the fruit colour', () => {
  let s = EMPTY_TRAIL_TINT;
  s = stepTrailTint(s, true, [], 100);
  s = stepTrailTint(s, true, [slice('#34f599')], 116);
  s = stepTrailTint(s, true, [], 132);
  assert.equal(trailTintAt(s, 100), null, 'points before the hit stay cold white');
  assert.equal(trailTintAt(s, 116), '#34f599');
  assert.equal(trailTintAt(s, 132), '#34f599');
});

test('a second hit in the same stroke re-tints the rest with the newer fruit', () => {
  let s = EMPTY_TRAIL_TINT;
  s = stepTrailTint(s, true, [slice('#34f599')], 100);
  s = stepTrailTint(s, true, [slice('#facc15')], 132);
  s = stepTrailTint(s, true, [], 148);
  assert.equal(trailTintAt(s, 116), '#34f599');
  assert.equal(trailTintAt(s, 132), '#facc15');
  assert.equal(trailTintAt(s, 148), '#facc15');
});

test('the tint lasts for the current stroke only; the fading tail keeps its colour', () => {
  let s = EMPTY_TRAIL_TINT;
  s = stepTrailTint(s, true, [slice('#f43f5e')], 100);
  s = stepTrailTint(s, true, [], 116);
  s = stepTrailTint(s, false, [], 132); // stroke ends
  assert.equal(trailTintAt(s, 116), '#f43f5e', 'the finished stroke fades in its colour');
  s = stepTrailTint(s, false, [], 150);
  s = stepTrailTint(s, true, [], 170); // a new stroke
  s = stepTrailTint(s, true, [], 186);
  assert.equal(trailTintAt(s, 170), null);
  assert.equal(trailTintAt(s, 186), null);
});

test('the combo bonus light is not a fruit and never tints the blade', () => {
  let s = EMPTY_TRAIL_TINT;
  s = stepTrailTint(s, true, [slice(COMBO_SLICE_COLOR)], 100);
  assert.equal(trailTintAt(s, 100), null);
  s = stepTrailTint(s, true, [{ type: 'bomb', x: 0, y: 0 }, { type: 'lifeLost', lives: 2 }], 116);
  assert.equal(trailTintAt(s, 116), null);
});

test('a slice outside a live stroke is ignored, old marks are pruned, the input is never mutated', () => {
  const s0 = stepTrailTint(EMPTY_TRAIL_TINT, false, [slice('#34f599')], 100);
  assert.equal(trailTintAt(s0, 100), null);
  const s1 = stepTrailTint(EMPTY_TRAIL_TINT, true, [slice('#34f599')], 100);
  const snapshot = JSON.stringify(s1);
  const s2 = stepTrailTint(s1, false, [], 116);
  assert.equal(JSON.stringify(s1), snapshot);
  const s3 = stepTrailTint(s2, false, [], 1000);
  assert.equal(s3.marks.length, 0);
  assert.equal(EMPTY_TRAIL_TINT.marks.length, 0);
});

test('strokeLiveFrom: the last trail point says whether a stroke is going on', () => {
  assert.equal(strokeLiveFrom([], false), false);
  assert.equal(strokeLiveFrom([], true), true, 'a still blade whose points aged out is still mid-stroke');
  assert.equal(strokeLiveFrom([pt(1), pt(2)], false), true);
  assert.equal(strokeLiveFrom([pt(1), pt(2, false)], true), false);
});
