import test from 'node:test';
import assert from 'node:assert/strict';
import { stageAt } from '../src/client/games/fruitNinja/difficultyLadder.js';
import { GeodeDirector, type GeodeDirectorContext } from '../src/client/games/fruitNinja/geodeDirector.js';
import { pickRelicPower } from '../src/client/games/fruitNinja/waveDirector.js';
import type { GeodeKind } from '../src/client/games/fruitNinja/types.js';

function rngFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function ctxAt(elapsedSec: number, over: Partial<GeodeDirectorContext> = {}): GeodeDirectorContext {
  return {
    elapsedSec,
    sample: stageAt(elapsedSec),
    lives: 3,
    maxLives: 3,
    powerActive: false,
    geodeInFlight: false,
    bombInFlight: false,
    peakClearedClean: false,
    recentCombo4: false,
    ...over,
  };
}

/** First time t >= from at which the arc allows a geode (breather or first 3 s of build). */
function firstWindowAfter(from: number): number {
  for (let t = from; t < from + 120; t += 0.1) {
    const s = stageAt(t);
    if (s.arc === 'breather' || (s.arc === 'build' && s.secIntoStage <= 3)) return t;
  }
  throw new Error('no window');
}

function kindShares(over: Partial<GeodeDirectorContext>, picks = 4000, seed = 1): Record<GeodeKind, number> {
  const d = new GeodeDirector();
  const rng = rngFrom(seed);
  d.pickKind(ctxAt(40), rng); // the forced first swarm
  const counts: Record<GeodeKind, number> = { geode_frenzy: 0, geode_swarm: 0, geode_relic: 0 };
  for (let i = 0; i < picks; i++) counts[d.pickKind(ctxAt(40, over), rng)]++;
  for (const k of Object.keys(counts) as GeodeKind[]) counts[k] /= picks;
  return counts;
}

test('no geode before 30 s; the first one is always a swarm', () => {
  const d = new GeodeDirector();
  for (let t = 0; t < 30; t += 0.25) assert.equal(d.shouldSpawn(ctxAt(t)), false, `spawn allowed at ${t}`);
  const t = firstWindowAfter(30);
  assert.equal(d.shouldSpawn(ctxAt(t)), true);
  for (let seed = 1; seed < 50; seed++) {
    assert.equal(new GeodeDirector().pickKind(ctxAt(t), rngFrom(seed)), 'geode_swarm');
  }
});

test('geodes spawn only in breather or within the first 3 s of build, never in peak', () => {
  for (let t = 30; t < 600; t += 0.25) {
    const s = stageAt(t);
    const allowed = new GeodeDirector().shouldSpawn(ctxAt(t));
    const window = s.arc === 'breather' || (s.arc === 'build' && s.secIntoStage <= 3);
    assert.equal(allowed, window, `t=${t} arc=${s.arc} sec=${s.secIntoStage.toFixed(2)}`);
  }
});

test('never with a bomb in flight, a geode in flight, or a power active', () => {
  const t = firstWindowAfter(30);
  const d = new GeodeDirector();
  assert.equal(d.shouldSpawn(ctxAt(t, { bombInFlight: true })), false);
  assert.equal(d.shouldSpawn(ctxAt(t, { geodeInFlight: true })), false);
  assert.equal(d.shouldSpawn(ctxAt(t, { powerActive: true })), false);
  assert.equal(d.shouldSpawn(ctxAt(t)), true);
});

test('at least 20 s between geodes and at most one per stage (per 30 s block in the abyss)', () => {
  const d = new GeodeDirector();
  const rng = rngFrom(3);
  const spawns: Array<{ t: number; key: string }> = [];
  for (let t = 0; t < 700; t += 0.1) {
    const c = ctxAt(t);
    if (d.shouldSpawn(c)) {
      d.pickKind(c, rng);
      spawns.push({ t, key: `${c.sample.stage.index}:${c.sample.block}` });
    }
  }
  assert.ok(spawns.length >= 15, `too few geodes: ${spawns.length}`);
  for (let i = 1; i < spawns.length; i++) {
    assert.ok(spawns[i].t - spawns[i - 1].t >= 20 - 1e-9, `gap ${spawns[i].t - spawns[i - 1].t}`);
    assert.notEqual(spawns[i].key, spawns[i - 1].key, `two geodes in ${spawns[i].key}`);
  }
});

test('never the same kind twice in a row', () => {
  const d = new GeodeDirector();
  const rng = rngFrom(9);
  let prev: GeodeKind | null = null;
  for (let i = 0; i < 2000; i++) {
    const k = d.pickKind(ctxAt(100, { lives: 1 + (i % 3) }), rng);
    assert.notEqual(k, prev);
    prev = k;
  }
});

test('with 1 life the relic is the most likely geode and clearly more frequent than at 3 lives', () => {
  const full = kindShares({ lives: 3 });
  const low = kindShares({ lives: 1 });
  assert.ok(low.geode_relic >= full.geode_relic * 1.2, `${low.geode_relic} vs ${full.geode_relic}`);
  assert.ok(low.geode_relic > low.geode_frenzy && low.geode_relic > low.geode_swarm);
});

test('peakClearedClean raises frenzy share; recentCombo4 raises swarm share', () => {
  const base = kindShares({});
  assert.ok(kindShares({ peakClearedClean: true }).geode_frenzy > base.geode_frenzy * 1.15);
  assert.ok(kindShares({ recentCombo4: true }).geode_swarm > base.geode_swarm * 1.08);
});

test('reset_lives is offered at most once per run in classic', () => {
  const d = new GeodeDirector();
  const rng = rngFrom(11);
  let resets = 0;
  for (let i = 0; i < 300; i++) if (d.pickPower(ctxAt(200, { lives: 1 }), rng) === 'reset_lives') resets++;
  assert.equal(resets, 1);
  d.reset();
  let again = 0;
  for (let i = 0; i < 300; i++) if (d.pickPower(ctxAt(200, { lives: 1 }), rng) === 'reset_lives') again++;
  assert.equal(again, 1, 'reset() must allow it again in a new run');
});

test('from stage 6 slow_mo and wide_blade are 1.5x more likely inside a relic', () => {
  const share = (stageIndex: number, kind: string) => {
    const rng = rngFrom(21);
    let n = 0;
    const picks = 20000;
    for (let i = 0; i < picks; i++) if (pickRelicPower('classic', 3, 3, rng, { stageIndex }) === kind) n++;
    return n / picks;
  };
  for (const kind of ['slow_mo', 'wide_blade']) {
    assert.ok(share(6, kind) / share(3, kind) > 1.15, kind);
  }
  // Without opts the old behaviour holds (geodes.test covers its distribution).
  assert.ok(['slow_mo', 'frenzy', 'double_points', 'wide_blade', 'combo_extend'].includes(pickRelicPower('classic', 3, 3, rngFrom(1))));
});
