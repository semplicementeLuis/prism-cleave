import assert from 'node:assert/strict';
import test from 'node:test';
import type { SoundEngine } from '../src/client/audio/soundEngine.js';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import type { RenderScene } from '../src/client/games/fruitNinja/renderer.js';
import type { FruitEntity } from '../src/client/games/fruitNinja/types.js';
import { ControllerPipeline } from '../src/client/input/controllerPipeline.js';

const RUN_LOG_KEY = 'prism_cleave_classic_run_log';
const BEST_STAGE_KEY = 'prism_cleave_best_stage_classic';

function withMockStorage<T>(fn: (store: Map<string, string>) => T, seed: Record<string, string> = {}): T {
  const store = new Map<string, string>(Object.entries(seed));
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  try {
    return fn(store);
  } finally {
    if (prev === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
    else (globalThis as { localStorage?: Storage }).localStorage = prev;
  }
}

function makeNoopSound(): SoundEngine {
  return new Proxy({}, { get: () => () => {} }) as unknown as SoundEngine;
}

interface Internals {
  lives: number;
  entities: FruitEntity[];
  banner: { headline: string; detail: string; color: string; life: number; maxLife: number } | null;
}
const internals = (e: FruitNinjaEngine) => e as unknown as Internals;

function newClassic(): { engine: FruitNinjaEngine; nowMs: { value: number } } {
  const engine = new FruitNinjaEngine(makeNoopSound(), { onFeedback: () => {} });
  engine.resize(1280, 720);
  engine.startGame('classic');
  return { engine, nowMs: { value: 1000 } };
}

/** Steps idle; immortal keeps lives topped up so an idle player survives. */
function run(
  engine: FruitNinjaEngine,
  nowMs: { value: number },
  totalSec: number,
  onStep: (scene: RenderScene, t: number) => void = () => {},
  immortal = true,
  stepSec = 0.025,
): RenderScene {
  const idle = new ControllerPipeline().state;
  let scene = engine.update(0.016, nowMs.value, idle, false, false);
  const steps = Math.ceil(totalSec / stepSec);
  for (let i = 0; i < steps; i++) {
    if (immortal) internals(engine).lives = 99;
    nowMs.value += Math.round(stepSec * 1000);
    scene = engine.update(stepSec, nowMs.value, idle, false, false);
    onStep(scene, (i + 1) * stepSec);
  }
  return scene;
}

test('classic: entities carry the stage gravityScale and fall with it', () => {
  withMockStorage(() => {
    const { engine, nowMs } = newClassic();
    let checked = false;
    run(engine, nowMs, 6, (scene) => {
      if (checked) return;
      const e = scene.entities.find((it) => !it.menuAction && it.vy < 0);
      if (!e) return;
      assert.ok(Math.abs((e.gravityScale ?? 1) - 0.92 * 0.92) < 1e-9, `gravityScale ${e.gravityScale}`);
      const vy0 = e.vy;
      nowMs.value += 25;
      const next = engine.update(0.025, nowMs.value, new ControllerPipeline().state, false, false).entities.find((it) => it.id === e.id);
      if (!next) return;
      const dv = next.vy - vy0;
      const expected = 720 * 1.12 * 0.92 * 0.92 * 0.025;
      assert.ok(Math.abs(dv - expected) < expected * 0.02, `dv ${dv} vs ${expected}`);
      checked = true;
    });
    assert.ok(checked, 'no rising fruit observed');
  });
});

test('classic: stage 1 keeps the screen sparse (soft cap 5)', () => {
  withMockStorage(() => {
    const { engine, nowMs } = newClassic();
    let most = 0;
    run(engine, nowMs, 21, (scene) => {
      most = Math.max(most, scene.entities.filter((e) => !e.menuAction).length);
    });
    assert.ok(most <= 7, `stage 1 had ${most} objects on screen`);
  });
});

test('classic: geodes come from the geode director — none before 30 s, the first is a swarm', () => {
  withMockStorage(() => {
    const { engine, nowMs } = newClassic();
    let firstKind: string | null = null;
    let firstAt = Infinity;
    run(engine, nowMs, 75, (scene, t) => {
      const g = scene.geodes?.[0];
      if (g && firstKind === null) {
        firstKind = g.kind;
        firstAt = t;
      }
    });
    assert.ok(firstAt >= 30, `first geode at ${firstAt}`);
    assert.equal(firstKind, 'geode_swarm');
  });
});

test('stage banner fires once per stage and yields to a geode banner already showing', () => {
  withMockStorage(() => {
    const { engine, nowMs } = newClassic();
    let stage2Shows = 0;
    let prev = '';
    run(engine, nowMs, 30, (scene) => {
      const h = scene.banner ? `${scene.banner.headline}|${scene.banner.detail}` : '';
      if (h === 'TAPPA 2|AMPIEZZA' && prev !== h) stage2Shows++;
      prev = h;
    });
    assert.equal(stage2Shows, 1);
    assert.equal(engine.getHudSnapshot().stageIndex, 2);
    assert.equal(engine.getHudSnapshot().stageName, 'Ampiezza');
  });
  withMockStorage(() => {
    const { engine, nowMs } = newClassic();
    run(engine, nowMs, 21.5);
    internals(engine).banner = { headline: 'GEODE', detail: 'X', color: '#fff', life: 6, maxLife: 6 };
    let sawStage2 = false;
    run(engine, nowMs, 12, (scene) => {
      if (scene.banner?.headline === 'TAPPA 2') sawStage2 = true;
    });
    assert.equal(sawStage2, false, 'stage banner must not replace or follow a geode banner');
  });
});

test('game over by misses records stage, cause, best stage and a run-log entry', () => {
  const prior = JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ at: `old${i}` })));
  withMockStorage(
    (store) => {
      const { engine, nowMs } = newClassic();
      run(engine, nowMs, 40, () => {}, false);
      const hud = engine.getHudSnapshot();
      assert.equal(hud.phase, 'gameover');
      assert.equal(hud.deathCause, 'misses');
      assert.ok((hud.stageIndex ?? 0) >= 1);
      assert.equal(hud.bestStageClassic, 4, 'a lower stage must not overwrite the best');
      assert.equal(hud.newStageRecord, false);
      assert.equal(store.get(BEST_STAGE_KEY), '4');
      const log = JSON.parse(store.get(RUN_LOG_KEY) ?? '[]');
      assert.equal(log.length, 50);
      const last = log[log.length - 1];
      assert.equal(last.cause, 'misses');
      assert.equal(last.stageReached, hud.stageIndex);
      assert.ok(last.durationSec > 0 && Array.isArray(last.missesByStage));
      assert.equal(last.missesByStage.reduce((a: number, b: number) => a + b, 0), 3);
    },
    { [RUN_LOG_KEY]: prior, [BEST_STAGE_KEY]: '4' },
  );
});

test('game over by bomb records cause bomb and raises the best stage', () => {
  withMockStorage((store) => {
    const { engine, nowMs } = newClassic();
    run(engine, nowMs, 25);
    const template = internals(engine).entities.find((e) => !e.menuAction);
    assert.ok(template);
    const bomb: FruitEntity = { ...template, id: 999999, kind: 'bomb', x: 640, y: 300, vx: 0, vy: 0, gravityScale: 0 };
    internals(engine).entities.push(bomb);
    const idle = new ControllerPipeline().state;
    for (const [x, slashing, speed] of [
      [0.42, false, 0],
      [0.58, true, 3.5],
    ] as const) {
      nowMs.value += 16;
      engine.update(0.016, nowMs.value, { ...idle, connected: true, source: 'mouse', x, y: 300 / 720, rawX: x, rawY: 300 / 720, isSlashing: slashing, speed }, false, false);
    }
    const hud = engine.getHudSnapshot();
    assert.equal(hud.phase, 'gameover');
    assert.equal(hud.deathCause, 'bomb');
    assert.equal(hud.bestStageClassic, 2);
    assert.equal(hud.newStageRecord, true);
    assert.equal(store.get(BEST_STAGE_KEY), '2');
  });
});

test('top_drop fruit costs a life only after crossing the screen', () => {
  withMockStorage(() => {
    const { engine, nowMs } = newClassic();
    run(engine, nowMs, 3);
    const template = internals(engine).entities.find((e) => !e.menuAction);
    assert.ok(template);
    internals(engine).entities = [{ ...template, id: 888888, kind: 'orange', x: 640, y: -40, vx: 0, vy: 30, gravityScale: 1, enteredScreen: false }];
    internals(engine).lives = 3;
    const idle = new ControllerPipeline().state;
    let livesWhileOnScreen = 3;
    for (let i = 0; i < 120; i++) {
      nowMs.value += 16;
      // keep only our fruit so other waves cannot cost lives
      internals(engine).entities = internals(engine).entities.filter((e) => e.id === 888888);
      const scene = engine.update(0.016, nowMs.value, idle, false, false);
      const f = scene.entities.find((e) => e.id === 888888);
      if (f && f.y < 720) livesWhileOnScreen = Math.min(livesWhileOnScreen, scene.hud.lives);
    }
    assert.equal(livesWhileOnScreen, 3, 'no life lost while the fruit is still on screen');
    assert.equal(engine.getHudSnapshot().lives, 2, 'one life lost after it fell out');
  });
});

test('zen mode is unchanged: first geode on the old 13–17 s timer', () => {
  withMockStorage(() => {
    const engine = new FruitNinjaEngine(makeNoopSound(), { onFeedback: () => {} });
    engine.resize(1280, 720);
    engine.startGame('zen');
    const nowMs = { value: 1000 };
    let firstAt = Infinity;
    run(engine, nowMs, 20, (scene, t) => {
      if ((scene.geodes?.length ?? 0) > 0 && firstAt === Infinity) firstAt = t;
    });
    assert.ok(firstAt >= 13 && firstAt <= 18, `zen first geode at ${firstAt}`);
    assert.equal(engine.getHudSnapshot().stageIndex ?? 0, 0);
  });
});
