import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32, valueNoise2D } from '../src/client/world/random.js';
import { roughOutline } from '../src/client/world/rockShape.js';
import { FloatBody, HUD_FLOATS, motionScale } from '../src/client/world/floatBody.js';
import { newGem, gemsToEject, ejectGem, riseGem, stepGem } from '../src/client/games/fruitNinja/hud/gemFlight.js';
import { ScoreLedger } from '../src/client/games/fruitNinja/hud/scoreLedger.js';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import { ControllerPipeline } from '../src/client/input/controllerPipeline.js';
import type { ControllerState } from '../src/client/input/controllerPipeline.js';
import type { SoundEngine } from '../src/client/audio/soundEngine.js';
import { LightMotes, motePosition } from '../src/client/games/fruitNinja/hud/lightMotes.js';
import { isTap } from '../src/client/games/fruitNinja/hud/pausePebble.js';
import { hudActions } from '../src/client/games/fruitNinja/hud/hudSignals.js';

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

test('FloatBody pose stays inside its amplitude with no kicks', () => {
  const b = new FloatBody({ ampX: 1.3, ampY: 3, ampRotDeg: 0.35, periodX: 9.7, periodY: 7.3, periodRot: 8.3, phase: 0, parallaxPx: 7 });
  for (let t = 0; t < 30; t += 0.1) {
    const p = b.pose(t, 0, 0, 1);
    assert.ok(Math.abs(p.x) <= 1.3 + 1e-9 && Math.abs(p.y) <= 3 * 1.35 + 1e-9 && Math.abs(p.rotDeg) <= 0.35 + 1e-9);
  }
});
test('FloatBody parallax moves opposite to the pointer by parallaxPx', () => {
  const b = new FloatBody({ ampX: 0, ampY: 0, ampRotDeg: 0, periodX: 9, periodY: 7, periodRot: 8, phase: 0, parallaxPx: 7 });
  assert.equal(b.pose(0, 1, 0, 1).x, -7);
});
test('FloatBody: two kicks in 100 ms and a 1 s frame gap stay bounded and settle', () => {
  const b = new FloatBody({ ampX: 0, ampY: 0, ampRotDeg: 0, periodX: 9, periodY: 7, periodRot: 8, phase: 0, parallaxPx: 0 });
  b.kick(0, 95, 22, 1); b.step(0.1); b.kick(0, 95, -22, 1);
  b.step(1.0);
  for (let i = 0; i < 200; i++) { b.step(1 / 60); const p = b.pose(0, 0, 0, 1); assert.ok(Math.abs(p.y) < 20 && Math.abs(p.rotDeg) < 10); }
  const p = b.pose(0, 0, 0, 1);
  assert.ok(Math.abs(p.y) < 0.05 && Math.abs(p.rotDeg) < 0.05);
});
test('FloatBody with motion 0 is perfectly still and ignores kicks', () => {
  const b = new FloatBody({ ampX: 1.3, ampY: 3, ampRotDeg: 0.35, periodX: 9.7, periodY: 7.3, periodRot: 8.3, phase: 1, parallaxPx: 7 });
  b.kick(10, 95, 22, 0); b.step(0.05);
  assert.deepEqual(b.pose(3.2, 0.8, -0.4, 0), { x: 0, y: 0, rotDeg: 0 });
});
test('HUD_FLOATS respect the amplitude bound and motionScale is 1 in Node', () => {
  for (const [name, f] of Object.entries(HUD_FLOATS)) {
    const ps = [f.periodX, f.periodY, f.periodRot];
    for (const p of ps) assert.ok(p >= 5 && p <= 10, `${name} period ${p}`);
    assert.ok(f.ampRotDeg >= 0.3 && f.ampRotDeg <= 0.9, `${name} rot`);
    assert.ok(f.parallaxPx >= 5 && f.parallaxPx <= 7, `${name} parallax`);
    assert.ok(1.35 * f.ampY >= 1.5 && 1.35 * f.ampY <= 3 + 1e-9, `${name} ampY`);
    for (const a of ps) for (const b of ps) {
      if (a <= b) continue;
      const r = a / b;
      assert.ok(Math.abs(r - Math.round(r)) > 0.02, `${name} periods ${a}/${b} near-multiple`);
    }
  }
  assert.equal(motionScale(), 1);
});
test('the audio pebble has its own float, out of step with the gear pebble', () => {
  const a = HUD_FLOATS.audio, g = HUD_FLOATS.pause;
  assert.ok(a, 'HUD_FLOATS.audio');
  assert.notEqual(a.phase, g.phase);
  assert.notEqual(a.periodY, g.periodY);
});

test('gemsToEject handles single and multi-life losses from the right', () => {
  assert.deepEqual(gemsToEject(3, 2), [2]);
  assert.deepEqual(gemsToEject(3, 0), [2, 1, 0]);
  assert.deepEqual(gemsToEject(2, 2), []);
  assert.deepEqual(gemsToEject(1, 3), []);
});
test('ejected gem pops toward camera, falls toward the geode and vanishes', () => {
  const g = newGem(); ejectGem(g, 2, 3, mulberry32(1));
  let peak = 1, ev = null, t = 0;
  while (!ev && t < 3) { ev = stepGem(g, 1 / 60); t += 1 / 60; peak = Math.max(peak, g.scale); }
  assert.equal(ev, 'vanished'); assert.equal(g.mode, 'gone');
  assert.ok(peak >= 1.2 && peak <= 1.3);
  assert.ok(t > 1.3 && t < 1.7);
  assert.ok(g.y > 0);
});
test('rise from eject or gone settles exactly in the socket', () => {
  for (const pre of ['eject', 'gone'] as const) {
    const g = newGem(); ejectGem(g, 0, 3, mulberry32(2)); stepGem(g, 0.3);
    if (pre === 'gone') while (stepGem(g, 1 / 60) !== 'vanished');
    riseGem(g, 0.14, 500, -30);
    let ev = null; for (let i = 0; i < 120 && !ev; i++) ev = stepGem(g, 1 / 60);
    assert.equal(ev, 'settled');
    assert.deepEqual([g.mode, g.x, g.y, g.rotDeg, g.scale, g.opacity], ['set', 0, 0, 0, 1, 1]);
  }
});

test('ScoreLedger never loses or doubles points and flushes at game over', () => {
  const l = new ScoreLedger();
  l.send(1); l.send(3);
  assert.equal(l.display(4), 0);
  l.arrive(1); assert.equal(l.display(4), 1);
  l.flush(); assert.equal(l.display(4), 4);
  l.arrive(3); assert.equal(l.display(4), 4);
});

test('LightMotes deliver exactly the points spawned, along a path that ends on target', () => {
  const lm = new LightMotes(); const rng = mulberry32(9);
  lm.spawn({ x: 600, y: 500 }, { x: 90, y: 60 }, '#ff3d6e', 3, rng);
  let total = 0; for (let i = 0; i < 120; i++) for (const a of lm.step(1 / 60)) total += a.points;
  assert.equal(total, 3);
  const m = { x0: 0, y0: 0, cx: 50, cy: -50, tx: 100, ty: 0, t: 1, dur: 1, color: '#fff', points: 1 };
  assert.deepEqual(motePosition(m), { x: 100, y: 0 });
});

test('LightMotes.clear returns undelivered points', () => {
  const lm = new LightMotes(); lm.spawn({ x: 0, y: 0 }, { x: 10, y: 10 }, '#fff', 5, mulberry32(1));
  lm.step(0.1);
  assert.equal(lm.clear(), 5);
});

function withEngine(fn: (engine: FruitNinjaEngine, ctrl: ControllerState) => void): void {
  const store = new Map<string, string>();
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  try {
    const noopSound = {
      playSlice: () => {}, playCombo: () => {}, playBombExplode: () => {}, playMiss: () => {},
      playCalibrate: () => {}, playGameStart: () => {}, playWhoosh: () => {},
    } as unknown as SoundEngine;
    const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {} });
    engine.resize(1280, 720);
    fn(engine, new ControllerPipeline().state);
  } finally {
    if (prev === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
    else (globalThis as { localStorage?: Storage }).localStorage = prev;
  }
}

test('engine emits lifeLost events whose sum matches lives lost, and freezes entities on pause', () => {
  withEngine((engine, ctrl) => {
    engine.startGame('classic');
    let now = 1000, lost = 0, scene = engine.update(0.016, now, ctrl, false, false);
    for (let i = 0; i < 600 && scene.hud.phase === 'playing'; i++) {
      now += 30; scene = engine.update(0.03, now, ctrl, false, false);
      lost += scene.events.filter((e) => e.type === 'lifeLost').length;
    }
    assert.equal(lost, 3);
    engine.startGame('classic');
    for (let i = 0; i < 60; i++) { now += 30; scene = engine.update(0.03, now, ctrl, false, false); }
    const before = scene.entities.filter((e) => !e.menuAction).length;
    engine.pauseGame(); scene = engine.update(0.03, now + 30, ctrl, false, false);
    assert.equal(scene.frozenEntities.length, before);
    assert.ok(scene.entities.every((e) => e.menuAction));
  });
});

test('pause pebble only pauses on a tap, not on a swipe that crosses it', () => {
  assert.equal(isTap({ x: 10, y: 10 }, { x: 14, y: 13 }), true);
  assert.equal(isTap({ x: 10, y: 10 }, { x: 16, y: 10 }), false);
});

const frame = (phase: string, mode: string, lives: number, score: number) => ({ phase, mode, lives, score });

test('bomb game over in Classic ejects the remaining gems right to left', () => {
  const a = hudActions(frame('playing', 'classic', 2, 40), frame('gameover', 'classic', 2, 40));
  assert.deepEqual(a.eject, [1, 0]);
  assert.equal(a.flushLight, true);
  assert.equal(a.newGame, false);
  assert.deepEqual(hudActions(frame('playing', 'classic', 0, 40), frame('gameover', 'classic', 0, 40)).eject, []);
});
test('gameover → new Classic game raises all three gems', () => {
  const a = hudActions(frame('gameover', 'classic', 0, 40), frame('playing', 'classic', 3, 0));
  assert.equal(a.newGame, true);
  assert.deepEqual(a.rise, [0, 1, 2]);
});
test('zen → classic raises the gems; a zen game raises none', () => {
  assert.deepEqual(hudActions(frame('menu', 'zen', 3, 12), frame('playing', 'classic', 3, 0)).rise, [0, 1, 2]);
  const z = hudActions(frame('menu', 'classic', 0, 0), frame('playing', 'zen', 3, 0));
  assert.equal(z.newGame, true);
  assert.deepEqual(z.rise, []);
  assert.deepEqual(hudActions(frame('playing', 'zen', 3, 10), frame('gameover', 'zen', 3, 10)).eject, []);
});
test('restart while playing or paused (score drops) is a new game that flushes the light', () => {
  for (const p of ['playing', 'paused']) {
    const a = hudActions(frame(p, 'classic', 1, 55), frame('playing', 'classic', 3, 0));
    assert.equal(a.newGame, true);
    assert.equal(a.flushLight, true);
    assert.deepEqual(a.rise, [0, 1, 2]);
  }
  const steady = hudActions(frame('playing', 'classic', 3, 10), frame('playing', 'classic', 3, 12));
  assert.deepEqual(steady, { newGame: false, flushLight: false, eject: [], rise: [] });
  const resume = hudActions(frame('paused', 'classic', 3, 10), frame('playing', 'classic', 3, 10));
  assert.equal(resume.newGame, false);
});

test('glintDue fires once at the leftmost tilt only', async () => {
  const { glintDue } = await import('../src/client/world/titleSlab.js');
  assert.equal(glintDue(-0.3, -0.31, -0.1, 0.05), true);
  assert.equal(glintDue(-0.3, -0.29, 0.05, 0.1), false);
  assert.equal(glintDue(0.3, 0.31, 0.1, -0.05), false);
});

test('sprite bake widths are quantized to 8 px', async () => {
  const { quantizeWidth } = await import('../src/client/world/spriteCache.js');
  assert.equal(quantizeWidth(272), 272);
  assert.equal(quantizeWidth(268.4), 272);
  assert.equal(quantizeWidth(267.9), 264);
  assert.equal(quantizeWidth(3), 8);
  const ws = new Set(Array.from({ length: 90 }, (_, i) => quantizeWidth(184 + i)));
  assert.ok(ws.size <= 13);
});
test('LruCache refreshes on hit and evicts the least recently used', async () => {
  const { LruCache } = await import('../src/client/world/spriteCache.js');
  const c = new LruCache<string, number>(2);
  c.set('a', 1); c.set('b', 2);
  assert.equal(c.get('a'), 1); // a is now the most recent
  c.set('c', 3);
  assert.equal(c.has('b'), false);
  assert.equal(c.get('a'), 1);
  assert.equal(c.get('c'), 3);
  assert.equal(c.size, 2);
});
test('SettledKeys holds the old key until a new one is stable for 150 ms', async () => {
  const { SettledKeys } = await import('../src/client/world/spriteCache.js');
  const s = new SettledKeys(150);
  assert.equal(s.pick('card', 'w272', 0, false), 'w272');
  assert.equal(s.pick('card', 'w264', 10, false), 'w272');
  assert.equal(s.pick('card', 'w256', 50, false), 'w272'); // still dragging: timer restarts
  assert.equal(s.pick('card', 'w256', 150, false), 'w272');
  assert.equal(s.pick('card', 'w256', 200, false), 'w256');
  assert.equal(s.pick('card', 'w272', 210, true), 'w272'); // already baked: no wait
});
