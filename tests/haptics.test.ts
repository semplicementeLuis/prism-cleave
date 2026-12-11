import assert from 'node:assert/strict';
import test from 'node:test';
import { SoundEngine } from '../src/client/audio/soundEngine.js';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import type { FruitEntity, FruitKind } from '../src/client/games/fruitNinja/types.js';
import { ControllerPipeline } from '../src/client/input/controllerPipeline.js';
import {
  HapticArbiter,
  HapticsEngine,
  detectHapticCapability,
  synthesizeFeedbackHaptic,
  synthesizeGestureHaptic,
} from '../src/client/input/hapticsEngine.js';
import {
  FB_FLAG_BONUS_FRUIT,
  FB_FLAG_CRITICAL,
  FB_FLAG_DOUBLE_POINTS,
  FB_FLAG_FRENZY,
  FB_FLAG_SHELL_CHIP,
  FB_FLAG_SLOW_MO,
  FB_FLAG_WIDE_BLADE,
  FEEDBACK_BOMB,
  FEEDBACK_COMBO,
  FEEDBACK_GEODE_HIT,
  FEEDBACK_GEODE_SHATTER,
  FEEDBACK_GEODE_SPAWN,
  FEEDBACK_MISS,
  FEEDBACK_POWER_UP,
  FEEDBACK_SLICE,
  FEEDBACK_STAGE_UP,
  FEEDBACK_WHOOSH,
  FRUIT_WEIGHT_HEAVY,
  FRUIT_WEIGHT_LIGHT,
  FRUIT_WEIGHT_MEDIUM,
  GEODE_CODE_FRENZY,
  GEODE_CODE_SWARM,
  POWER_CODE_COMBO_EXTEND,
  POWER_CODE_DOUBLE_POINTS,
  POWER_CODE_FRENZY,
  POWER_CODE_RESET_LIVES,
  POWER_CODE_SLOW_MO,
  POWER_CODE_TIME_BONUS,
  POWER_CODE_WIDE_BLADE,
} from '../src/shared/protocol.js';

function pulseEnergy(pattern: number[]): number {
  let sum = 0;
  for (let i = 0; i < pattern.length; i += 2) {
    sum += pattern[i] ?? 0;
  }
  return sum;
}

function withMockStorage<T>(fn: () => T): T {
  const store = new Map<string, string>();
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  try {
    return fn();
  } finally {
    if (prev === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
    else (globalThis as { localStorage?: Storage }).localStorage = prev;
  }
}

function makeNoopSound(): SoundEngine {
  return new Proxy({}, { get: () => () => {} }) as unknown as SoundEngine;
}

function makeCtrl(xNorm: number, yNorm: number, isSlashing: boolean, speed = 0) {
  const ctrl = new ControllerPipeline().state;
  return {
    ...ctrl,
    connected: true,
    source: 'mouse' as const,
    x: xNorm,
    y: yNorm,
    rawX: xNorm,
    rawY: yNorm,
    isSlashing,
    speed,
  };
}

function stepIdle(engine: FruitNinjaEngine, nowMs: { value: number }, totalSec: number, stepSec = 0.025) {
  const idle = new ControllerPipeline().state;
  const steps = Math.ceil(totalSec / stepSec);
  let scene = engine.update(0.016, nowMs.value, idle, false, false);
  for (let i = 0; i < steps; i++) {
    nowMs.value += Math.round(stepSec * 1000);
    scene = engine.update(stepSec, nowMs.value, idle, false, false);
  }
  return scene;
}

function slashAt(
  engine: FruitNinjaEngine,
  nowMs: { value: number },
  xPx: number,
  yPx: number,
  dx = 120,
  dy = 0,
  speed = 3.5,
) {
  const w = 1280;
  const h = 720;
  const x0 = Math.max(0.02, Math.min(0.98, (xPx - dx * 0.5) / w));
  const y0 = Math.max(0.02, Math.min(0.98, (yPx - dy * 0.5) / h));
  const x1 = Math.max(0.02, Math.min(0.98, (xPx + dx * 0.5) / w));
  const y1 = Math.max(0.02, Math.min(0.98, (yPx + dy * 0.5) / h));

  nowMs.value += 16;
  engine.update(0.016, nowMs.value, makeCtrl(x0, y0, false, 0), false, false);
  nowMs.value += 16;
  return engine.update(0.016, nowMs.value, makeCtrl(x1, y1, true, speed), false, false);
}

test('slice vibration scales by fruit weight tier, slash intensity, and motion boost', () => {
  const light = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.6,
    detail: FRUIT_WEIGHT_LIGHT,
    flags: 0,
  });
  const medium = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.6,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: 0,
  });
  const heavy = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.6,
    detail: FRUIT_WEIGHT_HEAVY,
    flags: 0,
  });
  assert.ok(light && medium && heavy);
  assert.ok(pulseEnergy(light.pattern) < pulseEnergy(medium.pattern));
  assert.ok(pulseEnergy(medium.pattern) < pulseEnergy(heavy.pattern));
  assert.ok(heavy.pattern.length >= 3, 'heavy fruit must have secondary crystal-fracture pulse');

  const slowCut = synthesizeFeedbackHaptic(
    { kind: FEEDBACK_SLICE, intensity: 0.35, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 },
    { motionBoost: 0 },
  );
  const fastCut = synthesizeFeedbackHaptic(
    { kind: FEEDBACK_SLICE, intensity: 1.25, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 },
    { motionBoost: 1 },
  );
  assert.ok(slowCut && fastCut);
  assert.ok(pulseEnergy(fastCut.pattern) > pulseEnergy(slowCut.pattern));
});

test('critical cleaves and active power modifiers reshape slice and whoosh waveforms', () => {
  const normal = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.8,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: 0,
  });
  const critical = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.8,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: FB_FLAG_CRITICAL,
  });
  const wide = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.8,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: FB_FLAG_WIDE_BLADE,
  });
  const doublePts = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.8,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: FB_FLAG_DOUBLE_POINTS,
  });
  const slowMo = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.8,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: FB_FLAG_CRITICAL | FB_FLAG_SLOW_MO,
  });
  const frenzy = synthesizeFeedbackHaptic({
    kind: FEEDBACK_SLICE,
    intensity: 0.8,
    detail: FRUIT_WEIGHT_MEDIUM,
    flags: FB_FLAG_CRITICAL | FB_FLAG_FRENZY,
  });

  assert.ok(normal && critical && wide && doublePts && slowMo && frenzy);
  assert.ok(critical.pattern.length >= 3);
  assert.ok(doublePts.pattern.length >= 3);
  assert.ok(wide.pattern[0] > normal.pattern[0]);
  assert.ok(slowMo.pattern[1] > critical.pattern[1]);
  assert.ok(frenzy.pattern[1] <= critical.pattern[1]);

  const airWhoosh = synthesizeFeedbackHaptic({ kind: FEEDBACK_WHOOSH, intensity: 0.8, detail: 0, flags: 0 });
  const wideWhoosh = synthesizeFeedbackHaptic({
    kind: FEEDBACK_WHOOSH,
    intensity: 0.8,
    detail: 0,
    flags: FB_FLAG_WIDE_BLADE,
  });
  assert.ok(airWhoosh && wideWhoosh);
  assert.equal(airWhoosh.priority, 0);
  assert.ok(wideWhoosh.pattern.length >= 3);
});

test('combo cascade grows dynamically with combo count and double-points accent', () => {
  const c2 = synthesizeFeedbackHaptic({ kind: FEEDBACK_COMBO, intensity: 0.5, detail: 2, flags: 0 });
  const c5 = synthesizeFeedbackHaptic({ kind: FEEDBACK_COMBO, intensity: 1.1, detail: 5, flags: 0 });
  const c5x2 = synthesizeFeedbackHaptic({
    kind: FEEDBACK_COMBO,
    intensity: 1.2,
    detail: 5,
    flags: FB_FLAG_DOUBLE_POINTS,
  });
  assert.ok(c2 && c5 && c5x2);
  assert.equal(c2.pattern.length, 3); // 2 pulses + 1 gap
  assert.equal(c5.pattern.length, 9); // 5 pulses + 4 gaps
  assert.ok(c5x2.pattern.length > c5.pattern.length);
  assert.ok(pulseEnergy(c5.pattern) > pulseEnergy(c2.pattern));
});

test('geodes, relic power-ups, and life misses emit distinct dynamic waveforms', () => {
  const g1 = synthesizeFeedbackHaptic({ kind: FEEDBACK_GEODE_HIT, intensity: 0.75, detail: 1, flags: 0 });
  const g4 = synthesizeFeedbackHaptic({ kind: FEEDBACK_GEODE_HIT, intensity: 0.6, detail: 4, flags: 0 });
  const g6Chip = synthesizeFeedbackHaptic({
    kind: FEEDBACK_GEODE_HIT,
    intensity: 0.7,
    detail: 6,
    flags: FB_FLAG_SHELL_CHIP,
  });
  assert.ok(g1 && g4 && g6Chip);
  assert.ok(g1.pattern.length >= 3);
  assert.equal(g4.pattern.length, 1);
  assert.equal(g6Chip.pattern.length, 3);

  const frenzyShatter = synthesizeFeedbackHaptic({
    kind: FEEDBACK_GEODE_SHATTER,
    intensity: 1.1,
    detail: GEODE_CODE_FRENZY,
    flags: 0,
  });
  const swarmShatter = synthesizeFeedbackHaptic({
    kind: FEEDBACK_GEODE_SHATTER,
    intensity: 1.1,
    detail: GEODE_CODE_SWARM,
    flags: 0,
  });
  assert.ok(frenzyShatter && swarmShatter);
  assert.notDeepEqual(frenzyShatter.pattern, swarmShatter.pattern);

  const powerCodes = [
    POWER_CODE_SLOW_MO,
    POWER_CODE_FRENZY,
    POWER_CODE_DOUBLE_POINTS,
    POWER_CODE_RESET_LIVES,
    POWER_CODE_TIME_BONUS,
    POWER_CODE_WIDE_BLADE,
    POWER_CODE_COMBO_EXTEND,
  ];
  const serialized = new Set<string>();
  for (const code of powerCodes) {
    const p = synthesizeFeedbackHaptic({ kind: FEEDBACK_POWER_UP, intensity: 1, detail: code, flags: 0 });
    assert.ok(p);
    assert.equal(p.priority, 4);
    serialized.add(JSON.stringify(p.pattern));
  }
  assert.equal(serialized.size, powerCodes.length, 'each of the 7 relic powers must have a distinct pattern');

  const miss2 = synthesizeFeedbackHaptic({ kind: FEEDBACK_MISS, intensity: 0.55, detail: 2, flags: 0 });
  const miss1 = synthesizeFeedbackHaptic({ kind: FEEDBACK_MISS, intensity: 0.8, detail: 1, flags: 0 });
  const miss0 = synthesizeFeedbackHaptic({ kind: FEEDBACK_MISS, intensity: 1.0, detail: 0, flags: 0 });
  assert.ok(miss2 && miss1 && miss0);
  assert.ok(pulseEnergy(miss2.pattern) < pulseEnergy(miss1.pattern));
  assert.ok(pulseEnergy(miss1.pattern) < pulseEnergy(miss0.pattern));
});

test('strength presets scale pulse energy and local gestures remain distinct', () => {
  const fb = { kind: FEEDBACK_SLICE, intensity: 0.8, detail: FRUIT_WEIGHT_MEDIUM, flags: FB_FLAG_CRITICAL };
  const subtle = synthesizeFeedbackHaptic(fb, { strength: 'subtle' });
  const normal = synthesizeFeedbackHaptic(fb, { strength: 'normal' });
  const strong = synthesizeFeedbackHaptic(fb, { strength: 'strong' });
  assert.ok(subtle && normal && strong);
  assert.ok(pulseEnergy(subtle.pattern) < pulseEnergy(normal.pattern));
  assert.ok(pulseEnergy(normal.pattern) < pulseEnergy(strong.pattern));

  const arm = synthesizeGestureHaptic('arm');
  const sheathe = synthesizeGestureHaptic('sheathe');
  const recenter = synthesizeGestureHaptic('recenter');
  assert.ok(arm.pattern[0] > sheathe.pattern[0]);
  assert.ok(recenter.pattern.length >= 3);
});

test('HapticArbiter enforces priority preemption and anti-chatter cooldowns', () => {
  const arbiter = new HapticArbiter();
  const combo = synthesizeFeedbackHaptic({ kind: FEEDBACK_COMBO, intensity: 1, detail: 4, flags: 0 })!;
  const whoosh = synthesizeFeedbackHaptic({ kind: FEEDBACK_WHOOSH, intensity: 0.8, detail: 0, flags: 0 })!;
  const bomb = synthesizeFeedbackHaptic({ kind: FEEDBACK_BOMB, intensity: 1, detail: 0, flags: 0 })!;
  const slice = synthesizeFeedbackHaptic({ kind: FEEDBACK_SLICE, intensity: 0.8, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 })!;

  assert.equal(arbiter.canFire('fb:combo', combo, 1000), true);
  // Lower-priority whoosh must NOT interrupt active combo
  assert.equal(arbiter.canFire('fb:whoosh', whoosh, 1020), false);
  // Higher-priority bomb MUST preempt active combo
  assert.equal(arbiter.canFire('fb:bomb', bomb, 1030), true);

  // Rapid duplicate slice inside minRepeatGapMs is suppressed
  arbiter.reset();
  assert.equal(arbiter.canFire('fb:slice', slice, 2000), true);
  assert.equal(arbiter.canFire('fb:slice', slice, 2010), false);
  assert.equal(arbiter.canFire('fb:slice', slice, 2030), true);
});

test('FruitNinjaEngine emits dynamic weight, critical, power, geode, stage, whoosh, and miss feedback', () => {
  withMockStorage(() => {
    const events: Array<{ kind: number; intensity?: number; detail?: number; flags?: number }> = [];
    const engine = new FruitNinjaEngine(makeNoopSound(), {
      onFeedback: (kind, intensity, detail, flags) => {
        events.push({ kind, intensity, detail, flags });
      },
    });
    engine.resize(1280, 720);
    engine.startGame('classic');

    const startEvt = events.find((e) => e.kind === 6);
    assert.ok(startEvt && startEvt.detail === 0);

    const internals = engine as unknown as {
      entities: FruitEntity[];
      elapsedPlaySec: number;
      lives: number;
    };

    const makeFruit = (id: number, kind: FruitKind, x: number, y: number): FruitEntity => ({
      id,
      kind,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: 46,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      vrX: 0,
      vrY: 0,
      vrZ: 0,
      spawnedAtMs: 1000,
      enteredScreen: true,
      gravityScale: 0,
    });

    const nowMs = { value: 2000 };

    // 1. Light vs Heavy fruit + critical center cleave
    events.length = 0;
    internals.entities = [makeFruit(9001, 'strawberry', 400, 360)];
    slashAt(engine, nowMs, 400, 360, 140, 0, 4.0);
    const lightSlice = events.find((e) => e.kind === FEEDBACK_SLICE);
    assert.ok(lightSlice);
    assert.equal(lightSlice.detail, FRUIT_WEIGHT_LIGHT);
    assert.ok(((lightSlice.flags ?? 0) & FB_FLAG_CRITICAL) !== 0, 'center fast cleave must set FB_FLAG_CRITICAL');
    assert.equal(events.some((e) => e.kind === FEEDBACK_WHOOSH), false, 'slice frame must suppress air whoosh');

    events.length = 0;
    nowMs.value += 250;
    internals.entities = [makeFruit(9002, 'watermelon', 600, 360)];
    slashAt(engine, nowMs, 600, 360, 140, 0, 4.0);
    const heavySlice = events.find((e) => e.kind === FEEDBACK_SLICE);
    assert.ok(heavySlice);
    assert.equal(heavySlice.detail, FRUIT_WEIGHT_HEAVY);

    // 2. Bonus 2-point fruit sets FB_FLAG_BONUS_FRUIT
    events.length = 0;
    nowMs.value += 250;
    internals.entities = [makeFruit(9003, 'pineapple', 700, 360)];
    slashAt(engine, nowMs, 700, 360, 140, 0, 4.0);
    const bonusSlice = events.find((e) => e.kind === FEEDBACK_SLICE);
    assert.ok(bonusSlice);
    assert.ok(((bonusSlice.flags ?? 0) & FB_FLAG_BONUS_FRUIT) !== 0);

    // 3. Fast empty-air swing emits FEEDBACK_WHOOSH
    events.length = 0;
    internals.entities = [];
    nowMs.value += 250;
    slashAt(engine, nowMs, 250, 200, 220, 0, 4.2);
    assert.equal(events.some((e) => e.kind === FEEDBACK_WHOOSH), true);

    // 4. Combo of 3 fruits emits FEEDBACK_COMBO with detail >= 3
    events.length = 0;
    nowMs.value += 250;
    internals.entities = [
      makeFruit(9010, 'orange', 500, 300),
      makeFruit(9011, 'orange', 540, 300),
      makeFruit(9012, 'orange', 580, 300),
    ];
    slashAt(engine, nowMs, 540, 300, 260, 0, 4.0);
    nowMs.value += 260;
    engine.update(0.02, nowMs.value, makeCtrl(0.5, 0.5, false, 0), false, false);
    const comboEvt = events.find((e) => e.kind === FEEDBACK_COMBO);
    assert.ok(comboEvt);
    assert.equal(comboEvt.detail, 3);

    // 5. Relic power-up emits FEEDBACK_POWER_UP with code and sets power flag on subsequent slice
    events.length = 0;
    const relic = engine.spawnGeode('geode_relic', 'double_points');
    assert.equal(events.some((e) => e.kind === FEEDBACK_GEODE_SPAWN), true);
    stepIdle(engine, nowMs, 0.35);
    slashAt(engine, nowMs, relic.x, relic.y, 140, 0, 3.5);
    const powerEvt = events.find((e) => e.kind === FEEDBACK_POWER_UP);
    assert.ok(powerEvt);
    assert.equal(powerEvt.detail, POWER_CODE_DOUBLE_POINTS);

    events.length = 0;
    nowMs.value += 200;
    internals.entities = [makeFruit(9020, 'orange', 640, 360)];
    slashAt(engine, nowMs, 640, 360, 140, 0, 3.5);
    const poweredSlice = events.find((e) => e.kind === FEEDBACK_SLICE);
    assert.ok(poweredSlice && ((poweredSlice.flags ?? 0) & FB_FLAG_DOUBLE_POINTS) !== 0);

    // 6. Geode focus hits + shell chip + shatter emit FEEDBACK_GEODE_HIT & FEEDBACK_GEODE_SHATTER
    events.length = 0;
    const frenzyGeode = engine.spawnGeode('geode_frenzy');
    let scene = stepIdle(engine, nowMs, 0.35);
    scene = slashAt(engine, nowMs, frenzyGeode.x, frenzyGeode.y, 140, 0, 3.5);
    for (let i = 0; i < 2; i++) {
      scene = stepIdle(engine, nowMs, 0.08, 0.025);
      const curG = scene.geodes?.[0];
      assert.ok(curG);
      scene = slashAt(engine, nowMs, curG.x, curG.y, 160, 0, 3.5);
    }
    const geodeHits = events.filter((e) => e.kind === FEEDBACK_GEODE_HIT);
    assert.ok(geodeHits.length >= 3);
    assert.equal(geodeHits.some((e) => ((e.flags ?? 0) & FB_FLAG_SHELL_CHIP) !== 0), true);

    for (let i = 0; i < 140; i++) {
      nowMs.value += 25;
      scene = engine.update(0.025, nowMs.value, makeCtrl(0.5, 0.5, false, 0), false, false);
      if (scene.focus === null) break;
    }
    const shatterEvt = events.find((e) => e.kind === FEEDBACK_GEODE_SHATTER);
    assert.ok(shatterEvt);
    assert.equal(shatterEvt.detail, GEODE_CODE_FRENZY);

    // 7. Stage advance emits FEEDBACK_STAGE_UP, and dropping a fruit emits FEEDBACK_MISS with remaining lives
    events.length = 0;
    internals.lives = 99;
    // Step into Stage 1 first so stageIndex === 1
    stepIdle(engine, nowMs, 2.5, 0.025);
    events.length = 0;
    internals.entities = [];
    internals.elapsedPlaySec = 25;
    for (let i = 0; i < 120 && !events.some((e) => e.kind === FEEDBACK_STAGE_UP); i++) {
      nowMs.value += 25;
      engine.update(0.025, nowMs.value, makeCtrl(0.5, 0.5, false, 0), false, false);
    }
    const stageEvt = events.find((e) => e.kind === FEEDBACK_STAGE_UP);
    assert.ok(stageEvt && (stageEvt.detail ?? 0) >= 2);

    events.length = 0;
    internals.lives = 2;
    internals.entities = [
      {
        ...makeFruit(9099, 'orange', 640, 820),
        vy: 300,
        gravityScale: 1,
      },
    ];
    nowMs.value += 25;
    engine.update(0.025, nowMs.value, makeCtrl(0.5, 0.5, false, 0), false, false);
    const missEvt = events.find((e) => e.kind === FEEDBACK_MISS);
    assert.ok(missEvt);
    assert.equal(missEvt.detail, 1);
  });
});

function withMockGlobals<T>(
  overrides: { window?: unknown; document?: unknown; navigator?: unknown },
  fn: () => T,
): T {
  const keys = ['window', 'document', 'navigator'] as const;
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const k of keys) {
    if (k in overrides) {
      prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
      Object.defineProperty(globalThis, k, {
        value: overrides[k],
        configurable: true,
        writable: true,
      });
    }
  }
  const restore = () => {
    for (const [k, desc] of prev) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete (globalThis as Record<string, unknown>)[k];
    }
  };
  try {
    const res = fn();
    if (res && typeof (res as unknown as PromiseLike<unknown>).then === 'function') {
      return Promise.resolve(res).finally(restore) as unknown as T;
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

test('SoundEngine unlocks from suspended and interrupted states, tracks isBlocked, and notifies subscribers', async () => {
  let ctxState: string = 'suspended';
  let silentStarts = 0;
  let resumeBehavior: 'run' | 'block' = 'block';
  let fakeCtxInstance: {
    state: string;
    sampleRate: number;
    destination: object;
    onstatechange: (() => void) | null;
    createBuffer: (_c: number, len: number, _r: number) => { getChannelData: () => Float32Array };
    createBufferSource: () => { buffer: unknown; connect: () => void; start: () => void };
    resume: () => Promise<void>;
    close: () => Promise<void>;
  } | null = null;

  class MockAudioContext {
    sampleRate = 44100;
    destination = {};
    onstatechange: (() => void) | null = null;
    get state() {
      return ctxState;
    }
    createBuffer(_c: number, len: number, _r: number) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {
          silentStarts++;
        },
      };
    }
    async resume() {
      if (resumeBehavior === 'run') {
        ctxState = 'running';
        this.onstatechange?.();
      }
    }
    async close() {
      ctxState = 'closed';
    }
    constructor() {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      fakeCtxInstance = this;
    }
  }

  const audioSession = { type: 'ambient' };
  await withMockGlobals(
    {
      window: { AudioContext: MockAudioContext },
      navigator: { audioSession },
    },
    async () => {
      const sound = new SoundEngine();
      const states: string[] = [];
      const unsub = sound.subscribeState((s) => states.push(s));

      // Blocked autoplay on initial mount
      const okBlocked = await sound.unlock();
      assert.equal(okBlocked, false);
      assert.equal(sound.isBlocked(), true);
      assert.equal(sound.isRunning(), false);
      assert.equal(audioSession.type, 'playback');
      assert.equal(silentStarts, 1);

      // Muting hides blocked state
      sound.setMuted(true);
      assert.equal(sound.isBlocked(), false);
      sound.setMuted(false);
      assert.equal(sound.isBlocked(), true);

      // User gesture unlocks from suspended
      resumeBehavior = 'run';
      const okUnlocked = await sound.unlock();
      assert.equal(okUnlocked, true);
      assert.equal(sound.isRunning(), true);
      assert.equal(sound.isBlocked(), false);

      // Safari 'interrupted' state transition + recovery
      ctxState = 'interrupted';
      fakeCtxInstance?.onstatechange?.();
      assert.equal(sound.isBlocked(), true);

      const okRecovered = await sound.unlock();
      assert.equal(okRecovered, true);
      assert.equal(sound.isRunning(), true);
      assert.equal(sound.isBlocked(), false);
      assert.ok(states.includes('suspended'));
      assert.ok(states.includes('interrupted'));
      assert.ok(states.includes('running'));

      unsub();
      sound.dispose();
    },
  );
});

test('SoundEngine.probe/unlock do not hang on pending resume() promises and recover from closed contexts', async () => {
  const instances: Array<{
    state: string;
    onstatechange: (() => void) | null;
    triggerStateChange: (next: string) => void;
  }> = [];
  let resumeHangs = true;
  let silentStarts = 0;

  class HangingAudioContext {
    state = 'suspended';
    sampleRate = 44100;
    destination = {};
    onstatechange: (() => void) | null = null;
    createBuffer(_c: number, len: number, _r: number) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {
          silentStarts++;
        },
      };
    }
    resume() {
      if (resumeHangs) {
        return new Promise<void>(() => {
          // Never resolves without a user gesture in Chrome/Safari
        });
      }
      this.state = 'running';
      this.onstatechange?.();
      return Promise.resolve();
    }
    async close() {
      this.state = 'closed';
    }
    triggerStateChange(next: string) {
      this.state = next;
      this.onstatechange?.();
    }
    constructor() {
      instances.push(this);
    }
  }

  await withMockGlobals(
    {
      window: { AudioContext: HangingAudioContext },
      navigator: {},
    },
    async () => {
      const sound = new SoundEngine();
      const states: string[] = [];
      const unsub = sound.subscribeState((s) => states.push(s));

      // 1. probe() notifies 'suspended' synchronously even when resume() hangs forever
      assert.equal(sound.probe(), false);
      assert.equal(sound.isBlocked(), true);
      assert.equal(sound.isRunning(), false);
      assert.deepEqual(states, ['suspended']);
      assert.equal(silentStarts, 0);

      // 2. unlock(25) respects timeout instead of hanging indefinitely on blocked resume()
      const okTimeout = await sound.unlock(25);
      assert.equal(okTimeout, false);
      assert.equal(sound.isBlocked(), true);
      assert.equal(silentStarts, 1);

      // 3. Subsequent browser state transition updates subscribers and clears isBlocked()
      instances[0].triggerStateChange('running');
      assert.equal(sound.isRunning(), true);
      assert.equal(sound.isBlocked(), false);
      assert.ok(states.includes('running'));

      // 4. Recover cleanly if AudioContext becomes 'closed'
      instances[0].triggerStateChange('closed');
      assert.equal(sound.isBlocked(), true);
      resumeHangs = false;
      assert.equal(sound.probe(), false);
      assert.equal(instances.length, 2);

      // Wait a microtask for non-blocking probe resume() to settle
      await Promise.resolve();
      assert.equal(sound.isRunning(), true);
      assert.equal(sound.isBlocked(), false);

      // Verify unlock() also creates a fresh context when closed
      instances[1].triggerStateChange('closed');
      const okRecreated = await sound.unlock(25);
      assert.equal(instances.length, 3);
      assert.equal(okRecreated, true);
      assert.equal(sound.isRunning(), true);

      unsub();
      sound.dispose();
    },
  );
});

test('HapticsEngine detects capabilities, handles iOS switch limits honestly, and bypasses cooldown in testPulse', () => {
  // 1. Native WebKit bridge
  const posted: unknown[] = [];
  withMockGlobals(
    {
      window: {
        webkit: {
          messageHandlers: {
            haptics: { postMessage: (msg: unknown) => posted.push(msg) },
          },
        },
      },
      navigator: { userAgent: 'iPhone', maxTouchPoints: 5 },
    },
    () => {
      assert.equal(detectHapticCapability(), 'native-bridge');
      const h = new HapticsEngine();
      assert.equal(h.playFeedback({ kind: FEEDBACK_SLICE, intensity: 0.9, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 }), true);
      assert.equal(posted.length, 1);
      assert.equal(h.testPulse(), true);
      assert.equal(posted.length, 2);
      h.dispose();
    },
  );

  // 2. Android navigator.vibrate + testPulse cooldown bypass + OS false return
  const vibCalls: unknown[] = [];
  let vibReturn = true;
  withMockGlobals(
    {
      window: {},
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14)',
        maxTouchPoints: 5,
        vibrate: (p: unknown) => {
          vibCalls.push(p);
          return vibReturn;
        },
      },
    },
    () => {
      assert.equal(detectHapticCapability(), 'vibrate');
      const h = new HapticsEngine();
      assert.equal(h.playFeedback({ kind: FEEDBACK_SLICE, intensity: 0.9, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 }), true);
      // Immediate second feedback within cooldown is throttled by arbiter
      assert.equal(h.playFeedback({ kind: FEEDBACK_SLICE, intensity: 0.9, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 }), false);
      // testPulse bypasses arbiter cooldown
      assert.equal(h.testPulse(), true);
      assert.equal(vibCalls.length, 2);

      // OS returning false propagates cleanly
      vibReturn = false;
      assert.equal(h.testPulse(), false);
      h.dispose();
    },
  );

  // 3. iOS Safari: playFeedback returns false, playGesture clicks <label for="__prism_haptic_sw">
  let labelClicks = 0;
  const appended: Array<{ tag: string; id?: string; htmlFor?: string }> = [];
  const makeEl = (tag: string) => {
    const el: Record<string, unknown> = {
      tag,
      style: {},
      attributes: new Map<string, string>(),
      parentNode: { removeChild: () => {} },
      setAttribute: (k: string, v: string) => {
        (el.attributes as Map<string, string>).set(k, v);
      },
      click: () => {
        if (tag === 'label') labelClicks++;
      },
    };
    return el;
  };
  withMockGlobals(
    {
      window: {},
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)', maxTouchPoints: 5 },
      document: {
        body: {
          appendChild: (el: { tag: string; id?: string; htmlFor?: string }) => {
            appended.push(el);
          },
        },
        getElementById: () => null,
        querySelector: () => null,
        createElement: (tag: string) => makeEl(tag),
      },
    },
    () => {
      assert.equal(detectHapticCapability(), 'ios-switch');
      const h = new HapticsEngine();
      assert.equal(h.playFeedback({ kind: FEEDBACK_SLICE, intensity: 1, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 }), false);
      assert.equal(labelClicks, 0);
      assert.equal(h.playGesture('arm'), true);
      assert.equal(labelClicks, 1);
      assert.ok(appended.some((e) => e.tag === 'input' && e.id === '__prism_haptic_sw'));
      assert.ok(appended.some((e) => e.tag === 'label' && e.htmlFor === '__prism_haptic_sw'));
      h.dispose();
    },
  );

  // 4. Unsupported desktop browser
  withMockGlobals(
    {
      window: {},
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 },
    },
    () => {
      assert.equal(detectHapticCapability(), 'none');
    },
  );
});
