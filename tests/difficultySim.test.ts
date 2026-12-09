import test from 'node:test';
import assert from 'node:assert/strict';
import { BEGINNER, SKILLED, isVisible, simulateRun, type RunResult } from '../scripts/sim/virtualPlayer.js';

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const cache = new Map<string, RunResult[]>();
function runs(profile: typeof BEGINNER, n: number): RunResult[] {
  const key = `${profile.name}:${n}`;
  if (!cache.has(key)) cache.set(key, Array.from({ length: n }, (_, i) => simulateRun(profile, 1000 + i)));
  return cache.get(key)!;
}

test('simulateRun is deterministic for a seed', () => {
  assert.deepEqual(simulateRun(BEGINNER, 42), simulateRun(BEGINNER, 42));
  assert.deepEqual(simulateRun(SKILLED, 7), simulateRun(SKILLED, 7));
});

test('skilled players outlive beginners (median over 60 seeds)', () => {
  const b = median(runs(BEGINNER, 60).map((r) => r.durationSec));
  const s = median(runs(SKILLED, 60).map((r) => r.durationSec));
  assert.ok(s > b * 1.5, `skilled ${s} vs beginner ${b}`);
});

test('beginner median in 1:40–2:30 and <15% of runs beyond 3:00 (120 seeds)', () => {
  const d = runs(BEGINNER, 120).map((r) => r.durationSec);
  const m = median(d);
  assert.ok(m >= 100 && m <= 150, `beginner median ${m.toFixed(1)} s`);
  const beyond = d.filter((x) => x > 180).length / d.length;
  assert.ok(beyond < 0.15, `beginner beyond 3:00: ${(beyond * 100).toFixed(0)}%`);
});

test('skilled median in 4:15–5:30 and <10% of runs beyond 7:00 (120 seeds)', () => {
  const d = runs(SKILLED, 120).map((r) => r.durationSec);
  const m = median(d);
  assert.ok(m >= 255 && m <= 330, `skilled median ${m.toFixed(1)} s`);
  const beyond = d.filter((x) => x > 420).length / d.length;
  assert.ok(beyond < 0.1, `skilled beyond 7:00: ${(beyond * 100).toFixed(0)}%`);
});

test("outside the two walls no stage causes >25% of a profile's deaths", () => {
  for (const profile of [BEGINNER, SKILLED]) {
    const rs = runs(profile, 120);
    const byStage = new Map<number, number>();
    for (const r of rs) byStage.set(r.stageReached, (byStage.get(r.stageReached) ?? 0) + 1);
    for (const [stage, n] of byStage) {
      if (stage === 5 || stage === 10 || stage === 11) continue;
      assert.ok(n / rs.length <= 0.25, `${profile.name}: stage ${stage} caused ${((n / rs.length) * 100).toFixed(0)}% of deaths`);
    }
  }
});

test('the virtual player cannot see a top_drop fruit before it is on screen', () => {
  const fruit = { x: 640, y: -30, radius: 40 };
  assert.equal(isVisible(fruit, 1280, 720), false);
  assert.equal(isVisible({ ...fruit, y: 12 }, 1280, 720), true);
  assert.equal(isVisible({ ...fruit, x: -10, y: 300 }, 1280, 720), false);
});

test('geodes are simulated: the relic rescue restores lives and runs get no shorter', () => {
  const on = Array.from({ length: 60 }, (_, i) => simulateRun(SKILLED, 1000 + i));
  const off = Array.from({ length: 60 }, (_, i) => simulateRun(SKILLED, 1000 + i, { geodes: false }));
  assert.ok(on.some((r) => r.livesRestored > 0), 'no run ever used reset_lives');
  assert.ok(on.every((r) => r.livesRestored <= 1), 'reset_lives more than once in a run');
  assert.ok(off.every((r) => r.livesRestored === 0));
  // The rescue is rare (relic + 1 life + reset rolled), so allow seed noise of 3%.
  assert.ok(median(on.map((r) => r.durationSec)) >= median(off.map((r) => r.durationSec)) * 0.97);
});
