import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import {
  FRUIT_SPECS,
  GEODE_FRENZY_THEMES,
  GEODE_KINDS,
  PLAYABLE_FRUITS,
  RELIC_POWER_SPECS,
  type FruitKind,
  type RelicPowerKind,
} from '../src/client/games/fruitNinja/types.js';
import { evaluateRollercoaster, WaveDirector } from '../src/client/games/fruitNinja/waveDirector.js';
import { ControllerPipeline } from '../src/client/input/controllerPipeline.js';
import type { SoundEngine } from '../src/client/audio/soundEngine.js';
import { LeaderboardStore } from '../src/server/leaderboardStore.js';
import { sanitizePlayerName } from '../src/shared/leaderboard.js';
import {
  createCalibrationBasis,
  projectOrientationToScreen,
  quatFromDeviceOrientation,
  segmentCircleIntersect,
} from '../src/shared/math.js';
import { OneEuroFilter2D } from '../src/shared/oneEuroFilter.js';
import {
  decodeFeedbackPacket,
  decodePingPacket,
  decodeSensorPacket,
  encodeFeedbackPacket,
  encodePingPacket,
  encodeSensorPacket,
  FEEDBACK_COMBO,
  FLAG_HOLD_MODE,
  FLAG_TOUCH_DOWN,
  PACKET_PING,
} from '../src/shared/protocol.js';

test('binary protocol round-trips sensor, ping, and feedback packets', () => {
  const sensorIn = {
    flags: FLAG_TOUCH_DOWN | FLAG_HOLD_MODE,
    seq: 4242,
    timestampMs: 987654,
    qx: 0.125,
    qy: -0.25,
    qz: 0.5,
    qw: 0.809,
    rotAlpha: 120.5,
    rotBeta: -45.25,
    rotGamma: 12.75,
    linAccelMag: 9.81,
    halfFovXDeg: 28,
  };
  const sensorBuf = encodeSensorPacket(sensorIn);
  const sensorOut = decodeSensorPacket(sensorBuf);
  assert.ok(sensorOut);
  assert.equal(sensorOut.flags, sensorIn.flags);
  assert.equal(sensorOut.seq, sensorIn.seq);
  assert.equal(sensorOut.timestampMs, sensorIn.timestampMs);
  assert.ok(Math.abs(sensorOut.qx - sensorIn.qx) < 1e-5);
  assert.ok(Math.abs(sensorOut.qw - sensorIn.qw) < 1e-5);
  assert.ok(Math.abs(sensorOut.linAccelMag - sensorIn.linAccelMag) < 1e-4);
  assert.equal(sensorOut.halfFovXDeg, 28);

  const pingBuf = encodePingPacket(PACKET_PING, { id: 77, sentAtMs: 12345 });
  const pingOut = decodePingPacket(pingBuf);
  assert.ok(pingOut);
  assert.equal(pingOut.type, PACKET_PING);
  assert.equal(pingOut.id, 77);
  assert.equal(pingOut.sentAtMs, 12345);

  const fbBuf = encodeFeedbackPacket({ kind: FEEDBACK_COMBO, intensity: 0.85 });
  const fbOut = decodeFeedbackPacket(fbBuf);
  assert.ok(fbOut);
  assert.equal(fbOut.kind, FEEDBACK_COMBO);
  assert.ok(Math.abs(fbOut.intensity - 0.85) < 1e-5);
});

test('quaternion laser-ray calibration works across flat, angled, and upright grips + alpha wrap-around', () => {
  for (const gripBeta of [0, 40, 82]) {
    for (const startAlpha of [0, 135, 355]) {
      const q0 = quatFromDeviceOrientation(startAlpha, gripBeta, 0);
      const basis = createCalibrationBasis(q0);

      // Center at calibration
      const center = projectOrientationToScreen(q0, basis, 30, 20);
      assert.ok(Math.abs(center.x - 0.5) < 1e-3, `beta=${gripBeta} alpha=${startAlpha} center x=${center.x}`);
      assert.ok(Math.abs(center.y - 0.5) < 1e-3, `beta=${gripBeta} alpha=${startAlpha} center y=${center.y}`);

      // Turning LEFT (+15° CCW around Z, including wrap past 360°!) moves cursor LEFT (x < 0.5)
      const qLeft = quatFromDeviceOrientation((startAlpha + 15) % 360, gripBeta, 0);
      const left = projectOrientationToScreen(qLeft, basis, 30, 20);
      assert.ok(left.x < 0.3, `expected left.x < 0.3, got ${left.x} (beta=${gripBeta})`);
      assert.ok(Math.abs(left.yawDeg + 15) < 0.5, `expected yawDeg ~ -15, got ${left.yawDeg}`);

      // Turning RIGHT (-15° CW around Z) moves cursor RIGHT (x > 0.5)
      const qRight = quatFromDeviceOrientation((startAlpha - 15 + 360) % 360, gripBeta, 0);
      const right = projectOrientationToScreen(qRight, basis, 30, 20);
      assert.ok(right.x > 0.7, `expected right.x > 0.7, got ${right.x} (beta=${gripBeta})`);

      // Pitching UP (+10° beta) moves cursor UP (y < 0.5)
      const qUp = quatFromDeviceOrientation(startAlpha, gripBeta + 10, 0);
      const up = projectOrientationToScreen(qUp, basis, 30, 20);
      assert.ok(up.y < 0.3, `expected up.y < 0.3, got ${up.y} (beta=${gripBeta})`);

      // Pitching DOWN (-10° beta) moves cursor DOWN (y > 0.5)
      const qDown = quatFromDeviceOrientation(startAlpha, gripBeta - 10, 0);
      const down = projectOrientationToScreen(qDown, basis, 30, 20);
      assert.ok(down.y > 0.7, `expected down.y > 0.7, got ${down.y} (beta=${gripBeta})`);
    }
  }
});

test('1 Euro filter suppresses jitter when still and tracks rapidly during fast slashes', () => {
  const filter = new OneEuroFilter2D({ minCutoff: 1.6, beta: 8.5, dCutoff: 1.0 });

  // 1. Still hand with ±0.015 jitter: filtered variance should be substantially lower
  let maxFilteredDev = 0;
  for (let i = 0; i < 60; i++) {
    const jitter = i % 2 === 0 ? 0.015 : -0.015;
    const out = filter.filter(0.5 + jitter, 0.5 - jitter, i / 60);
    if (i > 10) {
      maxFilteredDev = Math.max(maxFilteredDev, Math.abs(out.x - 0.5));
    }
  }
  assert.ok(maxFilteredDev < 0.008, `expected still jitter damped < 0.008, got ${maxFilteredDev}`);

  // 2. Fast slash from x=0.2 to x=0.8 over 120ms (7 frames at 60Hz): must stay tightly responsive
  filter.reset();
  let lastOut = { x: 0, y: 0 };
  for (let i = 0; i <= 7; i++) {
    const targetX = 0.2 + (0.6 * i) / 7;
    lastOut = filter.filter(targetX, 0.5, i / 60);
  }
  assert.ok(lastOut.x > 0.72, `expected fast slash to reach > 0.72 without heavy lag, got ${lastOut.x}`);
});

test('swept segment-circle intersection catches high-speed slashes that jump across a fruit', () => {
  // Blade jumps 400px in one frame directly through fruit at (500, 300) radius 40
  const hit = segmentCircleIntersect(300, 300, 700, 300, 500, 300, 40);
  assert.equal(hit.hit, true);
  assert.ok(Math.abs(hit.hitX - 500) < 1e-6);
  assert.ok(Math.abs(hit.t - 0.5) < 1e-6);

  // Near miss just outside radius
  const miss = segmentCircleIntersect(300, 350, 700, 350, 500, 300, 40);
  assert.equal(miss.hit, false);
});

test('classic leaderboard validates, sorts, ranks, and persists records to disk', () => {
  assert.equal(sanitizePlayerName('  Luis   Pro \t\n '), 'Luis Pro');
  assert.equal(sanitizePlayerName('   '), '');
  assert.equal(sanitizePlayerName('ABCDEFGHIJKLMNOPQRSTUVWXYZ').length, 18);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gyro-lb-'));
  try {
    const store = new LeaderboardStore(tmpDir);
    assert.equal(store.list().entries.length, 0);

    const badName = store.add({ name: '   ', score: 12 });
    assert.equal(badName.ok, false);

    const badScore = store.add({ name: 'Luis', score: 0 });
    assert.equal(badScore.ok, false);

    const r1 = store.add({ name: 'Marco', score: 25, fruitsSliced: 20, maxCombo: 3 });
    assert.equal(r1.ok, true);
    if (r1.ok) assert.equal(r1.data.rank, 1);

    const r2 = store.add({ name: 'Luis', score: 42, fruitsSliced: 35, maxCombo: 5 });
    assert.equal(r2.ok, true);
    if (r2.ok) assert.equal(r2.data.rank, 1);

    const r3 = store.add({ name: 'Sara', score: 25, fruitsSliced: 22, maxCombo: 4 });
    assert.equal(r3.ok, true);
    if (r3.ok) assert.equal(r3.data.rank, 2);

    // Reload from disk to confirm atomic persistence
    const reloaded = new LeaderboardStore(tmpDir);
    const list = reloaded.list();
    assert.equal(list.totalCount, 3);
    assert.deepEqual(
      list.entries.map((e) => [e.name, e.score]),
      [
        ['Luis', 42],
        ['Sara', 25],
        ['Marco', 25],
      ],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function createDeterministicRng(seed = 123456789): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('WaveDirector rollercoaster curve rises over time, accelerates peaks, and keeps bombs fair', () => {
  // 1. Monotonically increasing baseline & accelerating peak frequency in Classic
  let prevBaseline = 0;
  const peakTimes: number[] = [];
  let prevSample = evaluateRollercoaster(0, 'classic');
  let currSample = evaluateRollercoaster(0.5, 'classic');
  let sawBreather = false;
  let sawPeak = false;

  for (let t = 1; t <= 180; t += 0.5) {
    const nextSample = evaluateRollercoaster(t, 'classic');
    assert.ok(nextSample.baseline >= prevBaseline, `baseline must rise monotonically at t=${t}`);
    prevBaseline = nextSample.baseline;

    if (currSample.pacingPhase === 'breather') sawBreather = true;
    if (currSample.pacingPhase === 'peak') sawPeak = true;

    if (currSample.shapedWave > prevSample.shapedWave && currSample.shapedWave >= nextSample.shapedWave && currSample.shapedWave > 0.85) {
      peakTimes.push(t - 0.5);
    }
    prevSample = currSample;
    currSample = nextSample;
  }

  assert.ok(sawBreather && sawPeak, 'classic mode must alternate breather valleys and peak surges');
  assert.ok(peakTimes.length >= 6, `expected >= 6 peaks over 180s, got ${peakTimes.length}`);
  const firstInterval = peakTimes[1] - peakTimes[0];
  const lastInterval = peakTimes[peakTimes.length - 1] - peakTimes[peakTimes.length - 2];
  assert.ok(lastInterval < firstInterval, `expected peak interval to shorten (${lastInterval} < ${firstInterval})`);

  // 2. Classic wave planning constraints across normal and narrow viewports
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
  ] as const) {
    const director = new WaveDirector();
    const rng = createDeterministicRng(42);
    let elapsed = 0;
    while (elapsed <= 150) {
      const plan = director.planNextWave({ width, height, elapsedSec: elapsed, mode: 'classic', rng });
      const fruits = plan.items.filter((i) => i.kind !== 'bomb');
      const bombs = plan.items.filter((i) => i.kind === 'bomb');

      assert.ok(fruits.length >= 2, `every wave must contain at least 2 fruits (got ${fruits.length})`);
      if (elapsed < 7.5) {
        assert.equal(bombs.length, 0, `no bombs allowed during warmup t=${elapsed}`);
      }
      assert.ok(bombs.length / plan.items.length <= 0.4 + 1e-9, `bomb ratio exceeded 40% at t=${elapsed}`);

      for (const item of plan.items) {
        assert.ok(item.apexX >= width * 0.08 && item.apexX <= width * 0.92, `apexX out of safe bounds: ${item.apexX}`);
        assert.ok(item.apexY >= height * 0.12 && item.apexY <= height * 0.48, `apexY out of safe bounds: ${item.apexY}`);
      }

      const minRadius = Math.min(width, height) * FRUIT_SPECS.watermelon.baseRadius;
      for (const b of bombs) {
        for (const f of fruits) {
          const dist = Math.hypot(b.apexX - f.apexX, b.apexY - f.apexY);
          const dt = Math.abs(b.delaySec + b.tApex - (f.delaySec + f.tApex));
          assert.ok(
            dist >= minRadius * 2.2 || dt >= 0.3,
            `bomb too close to fruit at t=${elapsed}: dist=${dist}, dt=${dt}`,
          );
        }
      }

      elapsed += Math.max(0.75, plan.nextWaveDelaySec);
    }
  }

  // 3. Zen mode (60s): zero bombs, breather + peak + final climax
  const zenDirector = new WaveDirector();
  const zenRng = createDeterministicRng(99);
  let zenElapsed = 0;
  const zenPhases = new Set<string>();
  while (zenElapsed < 60) {
    const plan = zenDirector.planNextWave({ width: 1280, height: 720, elapsedSec: zenElapsed, mode: 'zen', rng: zenRng });
    zenPhases.add(plan.pacingPhase);
    assert.equal(
      plan.items.filter((i) => i.kind === 'bomb').length,
      0,
      `zen mode must never spawn bombs (t=${zenElapsed})`,
    );
    zenElapsed += Math.max(0.75, plan.nextWaveDelaySec);
  }
  assert.ok(zenPhases.has('breather') && zenPhases.has('peak') && zenPhases.has('climax'));
});

test('ControllerPipeline prevents teleport speed spikes and decays stale velocity to zero', () => {
  const pipeline = new ControllerPipeline();
  pipeline.setTuning({ mouseMode: true });

  // Jump cursor to top-left while released, then press down at bottom-right: start of stroke must NOT slash
  pipeline.ingestMouse(0.1, 0.1, false, 1000, false);
  pipeline.ingestMouse(0.9, 0.9, true, 1016, true);
  assert.equal(pipeline.state.speed, 0);
  assert.equal(pipeline.state.isSlashing, false);

  // Genuine drag movement triggers slashing
  pipeline.ingestMouse(0.7, 0.7, true, 1032, false);
  assert.ok(pipeline.state.speed > 0.22);
  assert.equal(pipeline.state.isSlashing, true);

  // When pointer stops moving for > 45ms, tick() zeroes velocity and stops slashing
  pipeline.tick(1090);
  assert.equal(pipeline.state.speed, 0);
  assert.equal(pipeline.state.isSlashing, false);

  // iPhone sensor stale check (> 90ms)
  pipeline.setTuning({ mouseMode: false });
  const q0 = quatFromDeviceOrientation(0, 30, 0);
  pipeline.ingestSensorPacket(
    {
      flags: 0,
      seq: 1,
      timestampMs: 2000,
      qx: q0.x,
      qy: q0.y,
      qz: q0.z,
      qw: q0.w,
      rotAlpha: 0,
      rotBeta: 0,
      rotGamma: 0,
      linAccelMag: 0,
      halfFovXDeg: 28,
    },
    2000,
  );
  const qFast = quatFromDeviceOrientation(-18, 30, 0);
  pipeline.ingestSensorPacket(
    {
      flags: 0,
      seq: 2,
      timestampMs: 2016,
      qx: qFast.x,
      qy: qFast.y,
      qz: qFast.z,
      qw: qFast.w,
      rotAlpha: 320,
      rotBeta: 0,
      rotGamma: 0,
      linAccelMag: 5,
      halfFovXDeg: 28,
    },
    2016,
  );
  assert.equal(pipeline.state.isSlashing, true);

  pipeline.tick(2120);
  assert.equal(pipeline.state.speed, 0);
  assert.equal(pipeline.state.isSlashing, false);
});

test('FruitNinjaEngine preserves 3D Game Over crystal orbs when losing the 3rd life in Classic mode', () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  try {
    const noopSound = {
      playSlice: () => {},
      playCombo: () => {},
      playBombExplode: () => {},
      playMiss: () => {},
      playCalibrate: () => {},
      playGameStart: () => {},
      playWhoosh: () => {},
    } as unknown as SoundEngine;

    const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {} });
    engine.resize(1280, 720);
    engine.startGame('classic');

    const idleCtrl = new ControllerPipeline().state;
    let nowMs = 1000;
    let scene = engine.update(0.016, nowMs, idleCtrl, false, false);

    // Step simulation without slicing until 3 fruits drop and trigger Game Over
    for (let i = 0; i < 600 && scene.hud.phase === 'playing'; i++) {
      nowMs += 30;
      scene = engine.update(0.03, nowMs, idleCtrl, false, false);
    }

    assert.equal(scene.hud.phase, 'gameover');
    assert.equal(scene.hud.lives, 0);
    assert.deepEqual(
      scene.entities.map((e) => e.menuAction),
      ['retry', 'back_menu'],
    );
    // Both orbs must stay strictly in the left area, clear of the right-hand leaderboard dock
    for (const orb of scene.entities) {
      assert.ok(orb.x < 1280 - 360, `expected orb.x (${orb.x}) left of right leaderboard dock`);
    }
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  }
});

test('ControllerPipeline.tick extrapolates cursor smoothly between sensor packets', () => {
  const pipeline = new ControllerPipeline();
  const q0 = quatFromDeviceOrientation(0, 30, 0);
  const q1 = quatFromDeviceOrientation(-12, 30, 0);

  const pkt = (q: typeof q0, seq: number, ms: number) => ({
    flags: 0,
    seq,
    timestampMs: ms,
    qx: q.x,
    qy: q.y,
    qz: q.z,
    qw: q.w,
    rotAlpha: 0,
    rotBeta: 0,
    rotGamma: 0,
    linAccelMag: 0,
    halfFovXDeg: 28,
  });

  pipeline.ingestSensorPacket(pkt(q0, 1, 1000), 1000);
  pipeline.ingestSensorPacket(pkt(q1, 2, 1016), 1016);
  const xAtPacket = pipeline.state.x;
  assert.ok(pipeline.state.vx > 0);

  pipeline.tick(1024);
  assert.ok(pipeline.state.x > xAtPacket, `expected tick(1024) to advance x past ${xAtPacket}, got ${pipeline.state.x}`);
});

test('ControllerPipeline.ingestSensorPacket preserves cursor position when suppressRecenter is true', () => {
  const pipeline = new ControllerPipeline();
  const q0 = quatFromDeviceOrientation(0, 30, 0);
  const qOff = quatFromDeviceOrientation(-14, 30, 0);

  const pkt = (q: typeof q0, seq: number, ms: number, flags = 0) => ({
    flags,
    seq,
    timestampMs: ms,
    qx: q.x,
    qy: q.y,
    qz: q.z,
    qw: q.w,
    rotAlpha: 0,
    rotBeta: 0,
    rotGamma: 0,
    linAccelMag: 0,
    halfFovXDeg: 28,
  });

  pipeline.ingestSensorPacket(pkt(q0, 1, 1000), 1000);
  pipeline.ingestSensorPacket(pkt(qOff, 2, 1016), 1016);
  const xBefore = pipeline.state.x;
  assert.ok(xBefore > 0.55);

  const didRecenter = pipeline.ingestSensorPacket(pkt(qOff, 3, 1032, 0b100), 1032, {
    suppressRecenter: true,
  });
  assert.equal(didRecenter, false);
  assert.ok(pipeline.state.x > 0.55);
});

test('ControllerPipeline smooths bursty packet arrival without snapping cursor on ingest', () => {
  const pipeline = new ControllerPipeline();
  const q0 = quatFromDeviceOrientation(0, 30, 0);
  const q1 = quatFromDeviceOrientation(-8, 30, 0);
  const q2 = quatFromDeviceOrientation(-14, 30, 0);

  const pkt = (q: typeof q0, seq: number, sensorMs: number) => ({
    flags: 0,
    seq,
    timestampMs: sensorMs,
    qx: q.x,
    qy: q.y,
    qz: q.z,
    qw: q.w,
    rotAlpha: 0,
    rotBeta: 0,
    rotGamma: 0,
    linAccelMag: 0,
    halfFovXDeg: 28,
  });

  pipeline.ingestSensorPacket(pkt(q0, 1, 1000), 1000);
  pipeline.ingestSensorPacket(pkt(q1, 2, 1016), 1016);
  pipeline.tick(1024);
  const xBeforeBurst = pipeline.state.x;

  // Simulate Wi-Fi burst: packet 3 arrives late at host (1035ms) with sensor timestamp 1032ms
  pipeline.ingestSensorPacket(pkt(q2, 3, 1032), 1035);
  assert.equal(pipeline.state.x, xBeforeBurst);

  pipeline.tick(1042);
  assert.ok(pipeline.state.x > xBeforeBurst);
});

test('Phase 1: all 12 playable crystal fruits have specs, GLB assets, and appear in WaveDirector', () => {
  assert.equal(PLAYABLE_FRUITS.length, 12);

  for (const kind of Object.keys(FRUIT_SPECS) as FruitKind[]) {
    const spec = FRUIT_SPECS[kind];
    assert.ok(spec.scaleBoost > 0, `${kind} must have positive scaleBoost`);
    assert.ok(spec.hitRadiusScale > 0, `${kind} must have positive hitRadiusScale`);
    const glbPath = path.resolve(process.cwd(), 'public/models', `crystal_${kind}.glb`);
    assert.ok(fs.existsSync(glbPath), `missing GLB asset: ${glbPath}`);
    const stat = fs.statSync(glbPath);
    assert.ok(stat.size > 2000, `GLB asset too small (${stat.size} B): ${glbPath}`);
  }

  const director = new WaveDirector();
  const rng = createDeterministicRng(2026);
  const seen = new Set<FruitKind>();
  let elapsed = 0;
  for (let w = 0; w < 45; w++) {
    const plan = director.planNextWave({ width: 1280, height: 720, elapsedSec: elapsed, mode: 'classic', rng });
    for (const item of plan.items) {
      if (item.kind !== 'bomb') seen.add(item.kind);
    }
    elapsed += Math.max(0.8, plan.nextWaveDelaySec);
  }
  for (const kind of PLAYABLE_FRUITS) {
    assert.ok(seen.has(kind), `WaveDirector did not spawn playable fruit: ${kind}`);
  }
});

test('Phase 2: all 3 closed geode GLBs exist and geode/relic catalogs are complete', () => {
  assert.equal(GEODE_KINDS.length, 3);
  assert.equal(GEODE_FRENZY_THEMES.length, 4);

  for (const gKind of GEODE_KINDS) {
    const glbPath = path.resolve(process.cwd(), 'public/models', `${gKind}.glb`);
    assert.ok(fs.existsSync(glbPath), `missing geode GLB asset: ${glbPath}`);
    const stat = fs.statSync(glbPath);
    assert.ok(stat.size > 5000, `geode GLB asset too small (${stat.size} B): ${glbPath}`);
  }

  const powers = Object.keys(RELIC_POWER_SPECS) as RelicPowerKind[];
  assert.equal(powers.length, 7);
  assert.deepEqual([...RELIC_POWER_SPECS.reset_lives.modes], ['classic']);
  assert.deepEqual([...RELIC_POWER_SPECS.time_bonus.modes], ['zen']);

  const zenPowers = powers.filter((p) => RELIC_POWER_SPECS[p].modes.includes('zen'));
  assert.ok(zenPowers.length >= 6, `expected at least 6 powers in Zen mode, got ${zenPowers.length}`);
});
