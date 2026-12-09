import assert from 'node:assert/strict';
import test from 'node:test';
import type { SoundEngine } from '../src/client/audio/soundEngine.js';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import { LivesRock } from '../src/client/games/fruitNinja/hud/livesRock.js';
import type { RenderScene } from '../src/client/games/fruitNinja/renderer.js';
import { FRUIT_SPECS, RELIC_POWER_SPECS, type RelicPowerKind } from '../src/client/games/fruitNinja/types.js';
import { pickRelicPower, WaveDirector } from '../src/client/games/fruitNinja/waveDirector.js';
import { ControllerPipeline } from '../src/client/input/controllerPipeline.js';

function withMockStorage<T>(fn: () => T): T {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  try {
    return fn();
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  }
}

function makeNoopSound(): SoundEngine {
  return {
    playSlice: () => {},
    playCombo: () => {},
    playBombExplode: () => {},
    playMiss: () => {},
    playCalibrate: () => {},
    playGameStart: () => {},
    playWhoosh: () => {},
    playGeodeSpawn: () => {},
    playGeodeFocusHit: () => {},
    playGeodeShatter: () => {},
    playPowerUp: () => {},
  } as unknown as SoundEngine;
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

function slashAt(
  engine: FruitNinjaEngine,
  nowMs: { value: number },
  xPx: number,
  yPx: number,
  dx = 120,
  dy = 0,
): RenderScene {
  const w = 1280;
  const h = 720;
  const x0 = Math.max(0.02, Math.min(0.98, (xPx - dx * 0.5) / w));
  const y0 = Math.max(0.02, Math.min(0.98, (yPx - dy * 0.5) / h));
  const x1 = Math.max(0.02, Math.min(0.98, (xPx + dx * 0.5) / w));
  const y1 = Math.max(0.02, Math.min(0.98, (yPx + dy * 0.5) / h));

  nowMs.value += 16;
  engine.update(0.016, nowMs.value, makeCtrl(x0, y0, false, 0), false, false);
  nowMs.value += 16;
  return engine.update(0.016, nowMs.value, makeCtrl(x1, y1, true, 3.5), false, false);
}

function stepIdle(engine: FruitNinjaEngine, nowMs: { value: number }, totalSec: number, stepSec = 0.025): RenderScene {
  const idle = new ControllerPipeline().state;
  const steps = Math.ceil(totalSec / stepSec);
  let scene = engine.update(0.016, nowMs.value, idle, false, false);
  for (let i = 0; i < steps; i++) {
    nowMs.value += Math.round(stepSec * 1000);
    scene = engine.update(stepSec, nowMs.value, idle, false, false);
  }
  return scene;
}

function createDeterministicRng(seed = 987654321): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('geode_frenzy enters Focus Mode, pauses Zen timer, chips shell plates, and shatters cleanly with zero lingering crystal', () => {
  withMockStorage(() => {
    const engine = new FruitNinjaEngine(makeNoopSound(), { onFeedback: () => {} });
    engine.resize(1280, 720);
    engine.startGame('zen');
    const nowMs = { value: 1000 };

    // Step 2.5s so normal fruits are on screen
    let scene = stepIdle(engine, nowMs, 2.5);
    assert.ok(scene.entities.length > 0, 'expected normal fruits before geode focus');

    // Spawn geode_frenzy and step briefly so it enters screen
    const g = engine.spawnGeode('geode_frenzy');
    scene = stepIdle(engine, nowMs, 0.35);

    // First slice triggers Focus Mode
    scene = slashAt(engine, nowMs, g.x, g.y);
    assert.ok(scene.focus, 'first slice must trigger Focus Mode');
    assert.equal(scene.focus.kind, 'geode_frenzy');
    assert.equal(scene.focus.hits, 1);
    assert.equal(scene.entities.length, 0, 'all non-focus fruits must dissolve cleanly');
    const timeAtFocusStart = scene.hud.timeLeftSec;

    // Deliver 5 more rapid slashes spaced >= 65ms apart -> reaches 6 hits & chips 2 shell plates
    for (let i = 0; i < 5; i++) {
      stepIdle(engine, nowMs, 0.075, 0.025);
      const curG = scene.geodes?.[0];
      assert.ok(curG);
      scene = slashAt(engine, nowMs, curG.x, curG.y, i % 2 === 0 ? 150 : -150, 40);
    }
    assert.ok(scene.focus && scene.focus.hits >= 6, `expected >= 6 hits, got ${scene.focus?.hits}`);
    assert.ok((scene.geodes?.[0]?.brokenPlatesMask ?? 0) > 0, 'progressive shell chipping must break plates during Focus Mode');
    assert.equal(scene.hud.timeLeftSec, timeAtFocusStart, 'Zen timer must stay paused during Focus Mode');

    // Advance until Focus Mode slicing window expires (2.8s total) -> shatters immediately (zero lingering crystal!)
    for (let i = 0; i < 140 && scene.focus !== null; i++) {
      nowMs.value += 25;
      scene = engine.update(0.025, nowMs.value, new ControllerPipeline().state, false, false);
    }

    assert.equal(scene.focus, null, 'Focus Mode must end immediately on shatter');
    assert.equal(scene.geodes?.length, 0, 'geode + inner crystal must vanish immediately on shatter');
    assert.ok((scene.shellPlates?.length ?? 0) >= 4, 'remaining basalt plates must explode outward');
    assert.ok(scene.shards.some((s) => s.geodeKind === 'geode_frenzy' && !s.isRockShard), 'crystal shards must burst immediately');
    assert.ok(scene.hud.score > 0, 'climax must award bonus points');
    assert.equal(scene.banner?.headline, `+${scene.hud.score} PUNTI`);
    assert.ok(scene.banner?.detail.includes('GEOIDE FURIA'));
  });
});

test('geode_swarm erupts staggered bonus fruits from edges/bottom without center clumping or life loss', () => {
  withMockStorage(() => {
    const engine = new FruitNinjaEngine(makeNoopSound(), { onFeedback: () => {} });
    engine.resize(1280, 720);
    engine.startGame('classic');
    const nowMs = { value: 1000 };

    const g = engine.spawnGeode('geode_swarm');
    let scene = stepIdle(engine, nowMs, 0.35);

    // 1st hit + 5 more hits = 6 hits => 5 + floor(6/2) = 8 bonus fruits
    scene = slashAt(engine, nowMs, g.x, g.y);
    for (let i = 0; i < 5; i++) {
      stepIdle(engine, nowMs, 0.08, 0.025);
      const curG = scene.geodes?.[0];
      assert.ok(curG);
      scene = slashAt(engine, nowMs, curG.x, curG.y, 140, -30);
    }
    assert.equal(scene.focus?.kind, 'geode_swarm');
    assert.equal(scene.focus?.hits, 6);
    assert.equal(scene.focus?.swarmCount, 8);

    // Step until Focus Mode shatters: NO center burst of fruits on the shatter frame itself!
    for (let i = 0; i < 130 && scene.focus !== null; i++) {
      nowMs.value += 25;
      scene = engine.update(0.025, nowMs.value, new ControllerPipeline().state, false, false);
    }
    assert.equal(scene.focus, null);
    assert.equal(scene.entities.length, 0, 'swarm fruits must NOT clump at center on the shatter frame');
    assert.equal(scene.banner?.headline, '+8 FRUTTI');

    // Step through the staggered launch window (~2.0s) and count distinct spawned bonus fruits
    const spawnedIds = new Set<number>();
    for (let i = 0; i < 80; i++) {
      nowMs.value += 25;
      scene = engine.update(0.025, nowMs.value, new ControllerPipeline().state, false, false);
      for (const e of scene.entities) {
        if (e.isBonusFruit) {
          assert.notEqual(e.kind, 'bomb');
          spawnedIds.add(e.id);
        }
      }
    }
    assert.equal(spawnedIds.size, 8, `expected 8 staggered bonus fruits, saw ${spawnedIds.size}`);

    // Let all bonus fruits drop off screen without slicing: lives must stay at 3
    for (let i = 0; i < 160 && scene.entities.some((e) => e.isBonusFruit); i++) {
      nowMs.value += 25;
      scene = engine.update(0.025, nowMs.value, new ControllerPipeline().state, false, false);
      if (!scene.entities.every((e) => e.isBonusFruit)) break;
    }
    assert.equal(scene.hud.lives, 3, 'dropped swarm bonus fruits must never cost lives');
  });
});

test('geode_relic single-slice triggers slow_mo, frenzy, double_points, wide_blade, combo_extend, time_bonus, and reset_lives', () => {
  withMockStorage(() => {
    const sliceRelic = (
      mode: 'classic' | 'zen',
      power: RelicPowerKind,
      setup?: (engine: FruitNinjaEngine, nowMs: { value: number }) => void,
    ): { engine: FruitNinjaEngine; scene: RenderScene; nowMs: { value: number } } => {
      const engine = new FruitNinjaEngine(makeNoopSound(), { onFeedback: () => {} });
      engine.resize(1280, 720);
      engine.startGame(mode);
      const nowMs = { value: 1000 };
      setup?.(engine, nowMs);
      const g = engine.spawnGeode('geode_relic', power);
      stepIdle(engine, nowMs, 0.35);
      const scene = slashAt(engine, nowMs, g.x, g.y);
      assert.equal(scene.focus, null, 'geode_relic must activate on single slice without Focus Mode');
      assert.equal(scene.geodes?.length, 0);
      assert.equal(scene.shellPlates?.length, 6);
      return { engine, scene, nowMs };
    };

    // 1. slow_mo slows Zen timer to ~0.48x while buff ticks in real time
    {
      const { engine, scene: startScene, nowMs } = sliceRelic('zen', 'slow_mo', (eng, ms) => {
        stepIdle(eng, ms, 1.5);
      });
      assert.equal(startScene.activePower?.kind, 'slow_mo');
      assert.equal(startScene.banner?.headline, 'RALLENTATO');
      const t0 = startScene.hud.timeLeftSec;
      const after1s = stepIdle(engine, nowMs, 1.0, 0.02);
      const deltaZen = t0 - after1s.hud.timeLeftSec;
      assert.ok(deltaZen > 0.35 && deltaZen < 0.6, `expected ~0.48s Zen drain during slow_mo, got ${deltaZen}`);
      assert.ok((after1s.activePower?.remainingSec ?? 0) < 6.2, 'power timer must tick in real time');
    }

    // 2. frenzy doubles fruit counts and removes all bombs
    {
      const { scene } = sliceRelic('classic', 'frenzy');
      assert.equal(scene.activePower?.kind, 'frenzy');
      const director = new WaveDirector();
      const rng = createDeterministicRng(555);
      for (let i = 0; i < 12; i++) {
        const plan = director.planNextWave({
          width: 1280,
          height: 720,
          elapsedSec: 30 + i * 2,
          mode: 'classic',
          frenzyActive: true,
          rng,
        });
        assert.ok(plan.items.length >= 6 && plan.items.length <= 10);
        assert.equal(plan.items.filter((it) => it.kind === 'bomb').length, 0);
      }
    }

    // 3. double_points multiplies fruit score by 2
    {
      const { engine, nowMs } = sliceRelic('zen', 'double_points');
      let scene = stepIdle(engine, nowMs, 0.1);
      for (let i = 0; i < 160 && !scene.entities.some((e) => e.kind !== 'bomb' && e.y < 580 && e.y > 120); i++) {
        scene = stepIdle(engine, nowMs, 0.04, 0.02);
      }
      const target = scene.entities.find((e) => e.kind !== 'bomb' && e.y < 580 && e.y > 120);
      assert.ok(target);
      const idsBefore = new Set(scene.entities.map((e) => e.id));
      const entitiesBefore = [...scene.entities];
      const before = scene.hud.score;
      scene = slashAt(engine, nowMs, target.x, target.y, 16, 0);
      const idsAfter = new Set(scene.entities.map((e) => e.id));
      const sliced = entitiesBefore.filter((e) => idsBefore.has(e.id) && !idsAfter.has(e.id));
      assert.ok(sliced.length >= 1, 'expected at least 1 fruit sliced');
      const expected = sliced.reduce((sum, e) => sum + FRUIT_SPECS[e.kind].points * 2, 0);
      assert.equal(scene.hud.score - before, expected);
    }

    // 4. time_bonus adds +8s to Zen countdown immediately
    {
      const { scene } = sliceRelic('zen', 'time_bonus', (eng, ms) => {
        stepIdle(eng, ms, 12.0);
      });
      assert.equal(scene.banner?.headline, '+8 SECONDI');
      assert.ok(scene.hud.timeLeftSec > 54, `expected Zen time boosted by +8s, got ${scene.hud.timeLeftSec}`);
    }

    // 5. wide_blade hits fruit at 1.28 * radius (outside normal 0.98 * radius)
    {
      const { engine, nowMs } = sliceRelic('zen', 'wide_blade');
      let scene = stepIdle(engine, nowMs, 0.1);
      for (let i = 0; i < 160 && !scene.entities.some((e) => e.kind !== 'bomb' && e.y < 580 && e.y > 120); i++) {
        scene = stepIdle(engine, nowMs, 0.04, 0.02);
      }
      const target = scene.entities.find((e) => e.kind !== 'bomb' && e.y < 580 && e.y > 120);
      assert.ok(target);
      assert.equal(scene.wideBladeActive, true);
      const before = scene.hud.score;
      const predY = target.y + target.vy * 0.032;
      scene = slashAt(engine, nowMs, target.x, predY + target.radius * 1.22, 160, 0);
      assert.ok(scene.hud.score > before, 'wide_blade must slice fruit at 1.22 * radius');
    }

    // 6. combo_extend rewards 2-fruit combos spaced 300ms apart with +4 bonus
    {
      const { engine, nowMs } = sliceRelic('zen', 'combo_extend');
      let scene = stepIdle(engine, nowMs, 0.1);
      for (
        let i = 0;
        i < 160 && scene.entities.filter((e) => e.kind !== 'bomb' && e.y < 580 && e.y > 120).length < 2;
        i++
      ) {
        scene = stepIdle(engine, nowMs, 0.04, 0.02);
      }
      const candidates = scene.entities.filter((e) => e.kind !== 'bomb' && e.y < 580 && e.y > 120);
      const f1 = candidates[0];
      const f2 = candidates[candidates.length - 1];
      assert.ok(f1 && f2 && f1.id !== f2.id);
      const before = scene.hud.score;
      const snap1 = [...scene.entities];
      scene = slashAt(engine, nowMs, f1.x, f1.y, 16, 0);
      const after1Ids = new Set(scene.entities.map((e) => e.id));
      const sliced1 = snap1.filter((e) => !after1Ids.has(e.id));

      scene = stepIdle(engine, nowMs, 0.28, 0.02); // > 170ms normal window, < 520ms extended window
      const f2Live = scene.entities.find((e) => e.id === f2.id);
      assert.ok(f2Live);
      const snap2 = [...scene.entities];
      scene = slashAt(engine, nowMs, f2Live.x, f2Live.y, 16, 0);
      const after2Ids = new Set(scene.entities.map((e) => e.id));
      const sliced2 = snap2.filter((e) => !after2Ids.has(e.id));

      const totalSliced = [...sliced1, ...sliced2];
      const fruitPts = totalSliced.reduce((sum, e) => sum + FRUIT_SPECS[e.kind].points, 0);
      scene = stepIdle(engine, nowMs, 0.65, 0.025); // flush extended combo
      assert.equal(
        scene.hud.score - before,
        fruitPts + totalSliced.length + 2,
        'combo_extend must grant (comboCount + 2) bonus',
      );
    }

    // 7. reset_lives restores 3/3 lives, emits livesRestored, and LivesRock raises missing gems
    {
      const engine = new FruitNinjaEngine(makeNoopSound(), { onFeedback: () => {} });
      engine.resize(1280, 720);
      engine.startGame('classic');
      const nowMs = { value: 1000 };
      const rock = new LivesRock(1);

      let scene = engine.update(0.016, nowMs.value, new ControllerPipeline().state, false, false);
      rock.sync(scene);
      rock.update(0.6);

      // Drop 2 fruits so lives == 1
      const internals = engine as unknown as { entities: unknown[] };
      for (let i = 0; i < 400 && scene.hud.lives > 1; i++) {
        // One fruit in flight at a time, so two drops can never land in the same frame.
        if (internals.entities.length > 1) internals.entities = internals.entities.slice(0, 1);
        nowMs.value += 30;
        scene = engine.update(0.03, nowMs.value, new ControllerPipeline().state, false, false);
        rock.sync(scene);
        rock.update(0.03);
      }
      assert.equal(scene.hud.lives, 1);
      // Clear the rest of the wave so a third drop cannot end the run while the relic rises.
      internals.entities = [];

      const g = engine.spawnGeode('geode_relic', 'reset_lives');
      for (let i = 0; i < 15; i++) {
        nowMs.value += 25;
        scene = engine.update(0.025, nowMs.value, new ControllerPipeline().state, false, false);
        rock.sync(scene);
        rock.update(0.025);
      }
      scene = slashAt(engine, nowMs, g.x, g.y);
      assert.equal(scene.hud.lives, 3);
      assert.equal(scene.banner?.headline, '3 VITE!');
      assert.ok(scene.events.some((e) => e.type === 'livesRestored' && e.lives === 3));

      rock.sync(scene);
      rock.update(0.02);
      const gems = (rock as unknown as { gems: Array<{ mode: string }> }).gems;
      assert.ok(gems.every((gem) => gem.mode === 'set' || gem.mode === 'rise'), 'missing gems must rise back into sockets');
    }
  });
});

test('pickRelicPower enforces mode rules and boosts reset_lives when low on lives', () => {
  const rng = createDeterministicRng(777);

  // Classic full lives: never reset_lives, never time_bonus
  for (let i = 0; i < 200; i++) {
    const p = pickRelicPower('classic', 3, 3, rng);
    assert.notEqual(p, 'reset_lives');
    assert.notEqual(p, 'time_bonus');
  }

  // Classic at 1 life: reset_lives picked frequently (> 25%)
  let resetCount = 0;
  for (let i = 0; i < 200; i++) {
    if (pickRelicPower('classic', 1, 3, rng) === 'reset_lives') resetCount++;
  }
  assert.ok(resetCount > 50, `expected frequent reset_lives at 1 life, got ${resetCount}/200`);

  // Zen mode: never reset_lives, exercises all 6 Zen powers
  const zenSeen = new Set<RelicPowerKind>();
  for (let i = 0; i < 240; i++) {
    const p = pickRelicPower('zen', 3, 3, rng);
    assert.notEqual(p, 'reset_lives');
    assert.ok(RELIC_POWER_SPECS[p].modes.includes('zen'));
    zenSeen.add(p);
  }
  assert.equal(zenSeen.size, 6, `expected all 6 Zen powers, saw ${[...zenSeen].join(', ')}`);
});
