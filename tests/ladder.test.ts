import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABYSS_STEP_SEC,
  STAGES,
  arcPhaseAt,
  stageAt,
  type LaunchOrigin,
} from '../src/client/games/fruitNinja/difficultyLadder.js';

const STAGE_COUNT_FINITE = 10;

function meanOver(from: number, to: number, pick: (t: number) => number): number {
  let sum = 0;
  let n = 0;
  for (let t = from; t < to; t += 0.5) {
    sum += pick(t);
    n++;
  }
  return sum / Math.max(1, n);
}

test('ladder: stage boundaries match the spec table', () => {
  const starts = [0, 22, 48, 78, 110, 142, 175, 208, 242, 275, 310];
  assert.deepEqual(
    STAGES.map((s) => s.startSec),
    starts,
  );
  assert.equal(stageAt(0).stage.index, 1);
  assert.equal(stageAt(115).stage.name, 'Wall 1');
  assert.equal(stageAt(280).stage.name, 'Wall 2');
  assert.equal(stageAt(400).stage.index, 11);
});

test('ladder: origins unlock one per stage in spec order and are cumulative', () => {
  const order: LaunchOrigin[] = [];
  for (const s of STAGES) if (s.novelty.kind === 'origin') order.push(s.novelty.origin);
  assert.deepEqual(order, ['bottom_center', 'bottom_wide', 'sides', 'corner_diagonal', 'cross', 'top_drop']);
  for (let i = 1; i < STAGES.length; i++) {
    for (const o of STAGES[i - 1].origins) assert.ok(STAGES[i].origins.includes(o), `${o} lost at stage ${i + 1}`);
    const added = STAGES[i].origins.filter((o) => !STAGES[i - 1].origins.includes(o));
    assert.ok(added.length <= 1, `stage ${i + 1} unlocks more than one origin`);
  }
});

test('ladder: arc is build (<0.55) -> peak (<0.80) -> breather', () => {
  assert.equal(arcPhaseAt(0.1), 'build');
  assert.equal(arcPhaseAt(0.6), 'peak');
  assert.equal(arcPhaseAt(0.9), 'breather');
});

test('ladder: the two walls end with at least 5 s of breather', () => {
  for (const name of ['Wall 1', 'Wall 2']) {
    const idx = STAGES.findIndex((s) => s.name === name);
    const end = STAGES[idx + 1].startSec;
    for (let t = end - 5; t < end; t += 0.25) {
      assert.equal(stageAt(t).arc, 'breather', `${name} not breathing at t=${t}`);
    }
  }
});

test('ladder: every stage is harder than the previous — denser, or (right after a wall) faster', () => {
  const rate: number[] = [];
  const speed: number[] = [];
  for (let i = 0; i < STAGE_COUNT_FINITE; i++) {
    rate.push(meanOver(STAGES[i].startSec, STAGES[i + 1].startSec, (t) => stageAt(t).fruitRate));
    speed.push(meanOver(STAGES[i].startSec, STAGES[i + 1].startSec, (t) => stageAt(t).speed));
  }
  for (let i = 1; i < rate.length; i++) {
    const afterWall = STAGES[i - 1].name.startsWith('Wall');
    if (afterWall) {
      // spec 5.3: the stage after a wall trades density for speed
      assert.ok(speed[i] > speed[i - 1], `stage ${i + 1} is not faster than the wall before it`);
      assert.ok(rate[i] > rate[i - 2], `stage ${i + 1} is not denser than the stage before the wall`);
    } else {
      assert.ok(rate[i] > rate[i - 1], `stage ${i + 1} mean ${rate[i]} <= stage ${i} mean ${rate[i - 1]}`);
    }
  }
});

test('ladder: every 40 s window between 0 and 600 s contains a stage or abyss-block change', () => {
  const key = (t: number) => `${stageAt(t).stage.index}:${stageAt(t).block}`;
  for (let start = 0; start + 40 <= 600; start += 1) {
    const first = key(start);
    let changed = false;
    for (let t = start; t <= start + 40; t += 0.5) {
      if (key(t) !== first) {
        changed = true;
        break;
      }
    }
    assert.ok(changed, `plateau of 40 s starting at ${start}`);
  }
});

test('ladder: no bombs in stage 1 or in any breather; breather waveSize collapses to min', () => {
  for (let t = 0; t < 22; t += 0.5) assert.equal(stageAt(t).bombShare, 0);
  for (let t = 0; t < 600; t += 0.5) {
    const s = stageAt(t);
    if (s.arc === 'breather') {
      assert.equal(s.bombShare, 0, `bombs in breather at ${t}`);
      assert.equal(s.doubleWaveChance, 0, `double waves in breather at ${t}`);
      assert.equal(s.waveSize[0], s.waveSize[1], `breather wave size not collapsed at ${t}`);
    }
  }
});

test('ladder: abyss escalates every 30 s and respects caps, even at 1 h', () => {
  assert.equal(ABYSS_STEP_SEC, 30);
  assert.ok(stageAt(345).fruitRate / stageAt(315).fruitRate > 1.02);
  assert.ok(stageAt(345).speed > stageAt(315).speed);
  const far = stageAt(3600);
  assert.ok(Number.isFinite(far.fruitRate) && Number.isFinite(far.speed));
  assert.ok(far.speed <= 1.35 + 1e-9, `speed cap exceeded: ${far.speed}`);
  assert.ok(far.fruitRate <= 5.5 * 1.25 + 1e-9, `fruit rate cap exceeded: ${far.fruitRate}`);
  assert.ok(far.bombShare <= 0.22 + 1e-9);
  assert.ok(far.stage.maxOnScreen <= 16);
});

// ---------------------------------------------------------------------------
// Task 2: classic WaveDirector driven by the ladder
// ---------------------------------------------------------------------------
import { FRUIT_SPECS } from '../src/client/games/fruitNinja/types.js';
import {
  ORIGIN_FORMATIONS,
  WaveDirector,
  type FormationKind,
  type WavePlan,
} from '../src/client/games/fruitNinja/waveDirector.js';

function createDeterministicRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface TimedPlan {
  t: number;
  plan: WavePlan;
}

function runClassic(seed: number, untilSec: number, width = 1280, height = 720): TimedPlan[] {
  const director = new WaveDirector();
  const rng = createDeterministicRng(seed);
  const out: TimedPlan[] = [];
  let t = 0;
  while (t < untilSec) {
    const plan = director.planNextWave({ width, height, elapsedSec: t, mode: 'classic', rng });
    out.push({ t, plan });
    t += plan.nextWaveDelaySec;
  }
  return out;
}

function originsOf(formation: FormationKind): LaunchOrigin[] {
  return (Object.keys(ORIGIN_FORMATIONS) as LaunchOrigin[]).filter((o) => ORIGIN_FORMATIONS[o].includes(formation));
}

const fruitsOf = (p: WavePlan) => p.items.filter((i) => i.kind !== 'bomb');
const bombsOf = (p: WavePlan) => p.items.filter((i) => i.kind === 'bomb');

test('classic director: measured fruit/s per stage tracks the ladder within ±20%', () => {
  const fruitsPerStage = new Array(10).fill(0);
  const seeds = 100;
  for (let seed = 1; seed <= seeds; seed++) {
    for (const { t, plan } of runClassic(seed, 310)) {
      fruitsPerStage[stageAt(t).stage.index - 1] += fruitsOf(plan).length;
    }
  }
  for (let i = 0; i < 10; i++) {
    const dur = STAGES[i + 1].startSec - STAGES[i].startSec;
    const measured = fruitsPerStage[i] / seeds / dur;
    const target = meanOver(STAGES[i].startSec, STAGES[i + 1].startSec, (t) => stageAt(t).fruitRate);
    assert.ok(Math.abs(measured / target - 1) <= 0.2, `stage ${i + 1}: measured ${measured.toFixed(2)} vs ${target.toFixed(2)}`);
  }
});

test('classic director: formations only use origins unlocked in the current stage', () => {
  for (let seed = 1; seed <= 20; seed++) {
    for (const { t, plan } of runClassic(seed, 420)) {
      const allowed = stageAt(t).stage.origins;
      for (const item of plan.items) {
        const os = originsOf(item.formation);
        assert.ok(os.length > 0, `formation ${item.formation} has no origin`);
        assert.ok(os.some((o) => allowed.includes(o)), `t=${t.toFixed(1)}: ${item.formation} not unlocked`);
      }
    }
  }
});

test('classic director: first wave of an origin stage is a bomb-free showcase of only that origin', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const plans = runClassic(seed, 300);
    for (const k of [2, 3, 4, 7, 9]) {
      const first = plans.find(({ t }) => stageAt(t).stage.index === k);
      assert.ok(first, `no plan in stage ${k}`);
      const { plan } = first;
      const stage = STAGES[k - 1];
      const prev = STAGES[k - 2];
      assert.ok(stage.novelty.kind === 'origin');
      assert.equal(plan.isShowcase, true, `stage ${k} first wave is not a showcase`);
      const fruits = fruitsOf(plan);
      assert.ok(fruits.length >= 2 && fruits.length <= 3, `showcase size ${fruits.length}`);
      assert.equal(bombsOf(plan).length, 0);
      for (const item of plan.items) {
        assert.ok(ORIGIN_FORMATIONS[stage.novelty.origin].includes(item.formation), `${item.formation} in showcase ${k}`);
        assert.ok(Math.abs(item.gravityScale - prev.speed[1] ** 2) < 1e-9);
      }
    }
  }
});

test('classic director: the first bomb of the run arrives in stage 2 alone with at most 2 fruits', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const first = runClassic(seed, 120).find(({ plan }) => bombsOf(plan).length > 0);
    assert.ok(first, 'no bomb at all in 120 s');
    assert.equal(stageAt(first.t).stage.index, 2, `first bomb at t=${first.t}`);
    assert.ok(first.t >= 35 - 1e-9, `first bomb too early: ${first.t}`);
    assert.equal(bombsOf(first.plan).length, 1);
    assert.ok(fruitsOf(first.plan).length <= 2);
  }
});

test('classic director: no bombs in stage 1, in breathers, in showcases, or with frenzyActive', () => {
  for (let seed = 1; seed <= 20; seed++) {
    for (const { t, plan } of runClassic(seed, 420)) {
      if (stageAt(t).stage.index === 1 || plan.pacingPhase === 'breather' || plan.isShowcase) {
        assert.equal(bombsOf(plan).length, 0, `bomb at t=${t.toFixed(1)} (${plan.pacingPhase}, showcase=${plan.isShowcase})`);
      }
    }
  }
  const director = new WaveDirector();
  const rng = createDeterministicRng(7);
  for (let t = 30; t < 400; t += 3) {
    const plan = director.planNextWave({ width: 1280, height: 720, elapsedSec: t, mode: 'classic', frenzyActive: true, rng });
    assert.equal(bombsOf(plan).length, 0);
    assert.ok(plan.items.length >= 6 && plan.items.length <= 10);
  }
});

test('classic director: double waves appear only from stage 3 (spec table) and use two different origins from stage 7', () => {
  let doubles = 0;
  for (let seed = 1; seed <= 20; seed++) {
    for (const { t, plan } of runClassic(seed, 420)) {
      if (!plan.secondFormation) continue;
      doubles++;
      const idx = stageAt(t).stage.index;
      assert.ok(idx >= 3, `double wave in stage ${idx}`);
      const second = plan.items.filter((i) => i.kind !== 'bomb' && i.formation === plan.secondFormation);
      assert.ok(second.length > 0);
      assert.ok(Math.min(...second.map((i) => i.delaySec)) >= 0.35 - 1e-9);
      if (idx >= 7) {
        const a = originsOf(plan.formation);
        const b = originsOf(plan.secondFormation);
        assert.ok(!a.some((o) => b.includes(o)), `stage ${idx}: same origin twice (${plan.formation}/${plan.secondFormation})`);
      }
    }
  }
  assert.ok(doubles > 50, `too few double waves: ${doubles}`);
});

test('classic director: bomb/fruit clearance scales with stage bombClearance', () => {
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
  ] as const) {
    const minR = Math.min(width, height) * FRUIT_SPECS.watermelon.baseRadius;
    for (let seed = 1; seed <= 10; seed++) {
      for (const { t, plan } of runClassic(seed, 400, width, height)) {
        const c = Math.min(1, stageAt(t).stage.bombClearance);
        for (const b of bombsOf(plan)) {
          for (const f of fruitsOf(plan)) {
            const dist = Math.hypot(b.apexX - f.apexX, b.apexY - f.apexY);
            const dt = Math.abs(b.delaySec + b.tApex - (f.delaySec + f.tApex));
            assert.ok(dist >= minR * 2.2 * c || dt >= 0.3 * c, `t=${t.toFixed(1)} dist=${dist.toFixed(1)} dt=${dt.toFixed(2)}`);
          }
        }
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Task 3: speed, apex bands, corner_diagonal and top_drop
// ---------------------------------------------------------------------------
import { remapApexY, solveBallisticLaunch } from '../src/client/games/fruitNinja/waveDirector.js';

test('speed k shortens flight time by 1/k and keeps the apex', () => {
  const a = solveBallisticLaunch(1280, 720, 640, 760, 640, 720 * 0.25, 1);
  const b = solveBallisticLaunch(1280, 720, 640, 760, 640, 720 * 0.25, 1.2 * 1.2);
  assert.ok(Math.abs(b.tApex - a.tApex / 1.2) < 1e-6);
  assert.ok(Math.abs(b.apexY - a.apexY) < 1e-6);
});

test('remapApexY maps the nominal 0.18..0.36 band onto the stage band', () => {
  assert.ok(Math.abs(remapApexY(0.18, [0.14, 0.46]) - 0.14) < 1e-9);
  assert.ok(Math.abs(remapApexY(0.36, [0.14, 0.46]) - 0.46) < 1e-9);
  assert.ok(Math.abs(remapApexY(0.1, [0.2, 0.32]) - 0.2) < 1e-9);
});

test('every classic formation stays inside safe bounds at 1280x720 and 640x480 through 600 s', () => {
  const seen = new Set<string>();
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
  ] as const) {
    for (let seed = 1; seed <= 15; seed++) {
      for (const { t, plan } of runClassic(seed, 600, width, height)) {
        for (const it of plan.items) {
          seen.add(it.formation);
          assert.ok(it.apexX >= width * 0.08 - 1e-6 && it.apexX <= width * 0.92 + 1e-6, `t=${t.toFixed(1)} ${it.formation} apexX ${it.apexX}`);
          assert.ok(it.apexY >= height * 0.12 - 1e-6 && it.apexY <= height * 0.48 + 1e-6, `t=${t.toFixed(1)} ${it.formation} apexY ${it.apexY}`);
          assert.ok(Number.isFinite(it.vx) && Number.isFinite(it.vy) && it.tApex > 0);
        }
      }
    }
  }
  assert.ok(seen.has('corner_diagonal') && seen.has('top_drop'));
});

test('stage apex bands reach low skimming apices from stage 6', () => {
  let lowest = 0;
  for (let seed = 1; seed <= 10; seed++) {
    for (const { t, plan } of runClassic(seed, 300)) {
      if (stageAt(t).stage.index < 6) continue;
      for (const it of plan.items) if (it.formation !== 'top_drop') lowest = Math.max(lowest, it.apexY / 720);
    }
  }
  assert.ok(lowest > 0.38, `lowest apex only ${lowest}`);
});

test('corner_diagonal launches from beyond a bottom corner and comes down on the far side, still on screen', () => {
  for (let seed = 1; seed <= 10; seed++) {
    for (const { plan } of runClassic(seed, 300)) {
      for (const it of plan.items.filter((i) => i.formation === 'corner_diagonal' && i.kind !== 'bomb')) {
        assert.ok(it.x < 0 || it.x > 1280, `x0 ${it.x}`);
        assert.ok(it.y > 720);
        // Where it is when it falls back to 0.75H: on the far side of the screen, still on screen.
        const g = 720 * 1.12 * it.gravityScale;
        const tLand = it.tApex + Math.sqrt((2 * (720 * 0.75 - it.apexY)) / g);
        const xLand = it.x + it.vx * tLand;
        assert.ok(xLand >= 0 && xLand <= 1280, `leaves the screen sideways: ${xLand}`);
        if (it.x < 0) assert.ok(xLand >= 1280 * 0.6, `does not cross: lands at ${xLand}`);
        else assert.ok(xLand <= 1280 * 0.4, `does not cross: lands at ${xLand}`);
      }
    }
  }
});

test('top_drop enters from above and reaches 0.35H inside the screen moving down', () => {
  let n = 0;
  for (let seed = 1; seed <= 10; seed++) {
    for (const { plan } of runClassic(seed, 340)) {
      for (const it of plan.items.filter((i) => i.formation === 'top_drop' && i.kind !== 'bomb')) {
        n++;
        assert.ok(it.y < 0);
        assert.ok(it.vy >= 0);
        assert.ok(Math.abs(it.apexY - 720 * 0.35) < 1e-6);
        assert.ok(it.apexX >= 1280 * 0.15 - 1e-6 && it.apexX <= 1280 * 0.85 + 1e-6);
        const g = 720 * 1.12 * it.gravityScale;
        const yAt = it.y + it.vy * it.tApex + 0.5 * g * it.tApex * it.tApex;
        assert.ok(Math.abs(yAt - 720 * 0.35) < 1e-3, `kinematics mismatch ${yAt}`);
      }
    }
  }
  assert.ok(n > 0, 'no top_drop fruit seen');
});

// ---------------------------------------------------------------------------
// Final-review fixes: real trajectories, not reported numbers
// ---------------------------------------------------------------------------
function samplePath(it: { x: number; y: number; vx: number; vy: number; gravityScale: number }, height: number, until: (x: number, y: number, vy: number) => boolean) {
  const g = height * 1.12 * it.gravityScale;
  let x = it.x;
  let y = it.y;
  let vy = it.vy;
  const dt = 1 / 240;
  for (let i = 0; i < 240 * 6; i++) {
    x += it.vx * dt;
    y += vy * dt;
    vy += g * dt;
    if (until(x, y, vy)) return { x, y };
  }
  return { x, y };
}

test('reported apexY is the height the fruit really reaches (side_volley included), both resolutions', () => {
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
  ] as const) {
    for (let seed = 1; seed <= 10; seed++) {
      for (const { t, plan } of runClassic(seed, 420, width, height)) {
        for (const it of plan.items) {
          if (it.formation === 'top_drop') continue;
          const peak = it.y - (it.vy * it.vy) / (2 * height * 1.12 * it.gravityScale);
          assert.ok(Math.abs(peak - it.apexY) < height * 0.01, `t=${t.toFixed(1)} ${it.formation}: peak ${peak.toFixed(0)} vs apexY ${it.apexY.toFixed(0)}`);
        }
      }
    }
  }
});

test('corner_diagonal fruit stay on screen until they fall out of the bottom, both resolutions', () => {
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
  ] as const) {
    for (let seed = 1; seed <= 15; seed++) {
      for (const { plan } of runClassic(seed, 420, width, height)) {
        for (const it of plan.items.filter((i) => i.formation === 'corner_diagonal' && i.kind !== 'bomb')) {
          let entered = false;
          const exit = samplePath(it, height, (x, y, vy) => {
            if (x > 0 && x < width && y < height) entered = true;
            return entered && (x < 0 || x > width || (vy > 0 && y > height));
          });
          assert.ok(exit.y > height, `left sideways at x=${exit.x.toFixed(0)}, y=${(exit.y / height).toFixed(2)}H`);
        }
      }
    }
  }
});
