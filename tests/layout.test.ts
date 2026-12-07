import assert from 'node:assert/strict';
import test from 'node:test';
import type { SoundEngine } from '../src/client/audio/soundEngine.js';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import {
  boxesOverlap,
  computeGameOverLayout,
  computeMenuLayout,
  computePauseLayout,
  relayoutCards,
  TARGET_VIEWPORTS,
  type Box,
} from '../src/client/games/fruitNinja/layout.js';
import type { FruitEntity, MenuAction } from '../src/client/games/fruitNinja/types.js';
import type { ControllerState } from '../src/client/input/controllerPipeline.js';
import { buildRimTeeth } from '../src/client/world/sky.js';

function card(id: number, action: MenuAction, x: number, extra: Partial<FruitEntity> = {}): FruitEntity {
  return {
    id, kind: 'watermelon', x, y: 300, anchorX: x, anchorY: 300, vx: 0, vy: 0, radius: 40,
    rotX: 0.2, rotY: 0.3, rotZ: 0.1, vrX: 0.3, vrY: 0.8, vrZ: 0.1,
    spawnedAtMs: 1000, enteredScreen: true, menuAction: action, menuTitle: action.toUpperCase(),
    menuCardWidth: 250, hoverAmount: 0, ...extra,
  };
}

test('relayoutCards keeps identity, spawn time, spin and hover; takes only the new layout', () => {
  const prev = [
    card(1, 'start_classic', 200, { rotY: 4.2, rotX: 1.1, hoverAmount: 0.8, spawnedAtMs: 1234 }),
    card(2, 'start_zen', 500, { rotY: -2.5, spawnedAtMs: 1234 }),
  ];
  const next = [
    card(10, 'start_classic', 320, { anchorY: 410, y: 410, radius: 36, menuCardWidth: 210, spawnedAtMs: 9999, rotY: 0.3 }),
    card(11, 'start_zen', 640, { anchorY: 410, y: 410, radius: 36, menuCardWidth: 210, spawnedAtMs: 9999 }),
  ];
  const out = relayoutCards(prev, next);
  assert.deepEqual(out.map((e) => e.id), [1, 2]);
  assert.deepEqual(out.map((e) => e.spawnedAtMs), [1234, 1234]);
  assert.equal(out[0].rotY, 4.2);
  assert.equal(out[0].rotX, 1.1);
  assert.equal(out[0].hoverAmount, 0.8);
  assert.equal(out[1].rotY, -2.5);
  assert.deepEqual(out.map((e) => e.anchorX), [320, 640]);
  assert.deepEqual(out.map((e) => e.x), [320, 640]);
  assert.deepEqual(out.map((e) => e.anchorY), [410, 410]);
  assert.deepEqual(out.map((e) => e.radius), [36, 36]);
  assert.deepEqual(out.map((e) => e.menuCardWidth), [210, 210]);
  // the same objects: the renderer's card map never sees an id vanish
  assert.equal(out[0], prev[0]);
});

test('relayoutCards falls back to the next list when the set of actions changed', () => {
  const prev = [card(1, 'start_classic', 200), card(2, 'start_zen', 500)];
  const next = [card(10, 'resume', 320), card(11, 'back_menu', 640)];
  assert.equal(relayoutCards(prev, next), next);
  assert.equal(relayoutCards([card(1, 'resume', 0)], next), next);
});

const idle: ControllerState = {
  x: 0.5, y: 0.5, rawX: 0.5, rawY: 0.5, speed: 0, isSlashing: false, connected: false,
  source: 'iphone', holdMode: false, touchDown: false,
} as unknown as ControllerState;

function withStorage(fn: () => void): void {
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
    getItem: () => null,
    setItem: () => {},
  };
  try {
    fn();
  } finally {
    if (prev === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
    else (globalThis as { localStorage?: Storage }).localStorage = prev;
  }
}

const noopSound = new Proxy({}, { get: () => () => {} }) as unknown as SoundEngine;

test('engine.resize in menu / pause / game over keeps card ids and spawn times, moves the cards', () => {
  withStorage(() => {
    const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {} });
    engine.resize(1920, 1080);
    let scene = engine.update(0.016, 5000, idle, false, false);
    const before = scene.entities.map((e) => ({ id: e.id, t: e.spawnedAtMs, x: e.anchorX, rotY: e.rotY }));
    for (const [w, h] of [[1700, 1000], [1400, 820], [1024, 640]]) engine.resize(w, h);
    scene = engine.update(0.016, 5016, idle, false, false);
    assert.deepEqual(scene.entities.map((e) => e.id), before.map((b) => b.id));
    assert.deepEqual(scene.entities.map((e) => e.spawnedAtMs), before.map((b) => b.t));
    assert.notDeepEqual(scene.entities.map((e) => e.anchorX), before.map((b) => b.x));
    // spin continues from where it was (one 16 ms step), no reset to the initial angle
    scene.entities.forEach((e, i) => assert.ok(Math.abs(e.rotY - before[i].rotY) < 0.1));

    engine.startGame('classic');
    engine.update(0.016, 6000, idle, false, false);
    engine.pauseGame();
    const paused = engine.update(0.016, 6016, idle, false, false).entities.map((e) => e.id);
    engine.resize(1280, 720);
    assert.deepEqual(engine.update(0.016, 6032, idle, false, false).entities.map((e) => e.id), paused);
  });
});

test('engine.resize in lab clamps the targets back inside the new bounds', () => {
  withStorage(() => {
    const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {} });
    engine.resize(3440, 1440);
    engine.enterLab();
    engine.resize(1024, 640);
    const scene = engine.update(0.016, 5000, idle, false, false);
    assert.equal(scene.labTargets.length, 1);
    for (const t of scene.labTargets) {
      assert.ok(t.x - t.radius >= 0 && t.x + t.radius <= 1024, `x ${t.x}`);
      assert.ok(t.y - t.radius >= 0 && t.y + t.radius <= 640, `y ${t.y}`);
    }
    const back = scene.entities.find((e) => e.menuAction === 'back_menu')!;
    assert.ok(back.x < 1024 && back.y < 640);
  });
});

const teeth = buildRimTeeth(99);
/** Highest rim tooth tip (CSS px) under the horizontal span of a box. */
function rimTop(b: Box, w: number, h: number): number {
  let top = Infinity;
  for (const c of teeth) {
    const x = c.x * w, half = c.w * w;
    if (x + half < b.left || x - half > b.right) continue;
    top = Math.min(top, (c.base - c.h) * h);
  }
  return top;
}

function assertApart(a: Box, b: Box, label: string): void {
  assert.ok(!boxesOverlap(a, b), `${label}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}

test('menu layout: title, cards, plaque, footer hint, rim and corner pebbles never overlap', () => {
  assert.ok(TARGET_VIEWPORTS.length >= 7);
  for (const [w, h] of TARGET_VIEWPORTS) {
    const L = computeMenuLayout(w, h);
    const tag = `${w}x${h}`;
    assertApart(L.title, L.cards, `${tag} title/cards`);
    assertApart(L.cards, L.plaque, `${tag} cards/plaque`);
    assertApart(L.plaque, L.footer, `${tag} plaque/footer`);
    assertApart(L.cards, L.footer, `${tag} cards/footer`);
    for (const corner of [L.pebble, L.topLeftReserve]) {
      for (const [name, b] of [['title', L.title], ['cards', L.cards], ['plaque', L.plaque]] as const) {
        assertApart(corner, b, `${tag} corner/${name}`);
      }
    }
    assert.ok(L.footer.bottom <= rimTop(L.footer, w, h), `${tag} footer over the rim teeth`);
    assert.ok(L.plaque.top >= L.cards.bottom, `${tag} plaque under the cards`);
    assert.ok(L.cards.left >= 0 && L.cards.right <= w, `${tag} cards on screen`);
    // ultrawide: centred and not stretched
    assert.ok(Math.abs((L.cards.left + L.cards.right) / 2 - w / 2) < 1, `${tag} centred`);
    assert.ok(L.cardW <= 340, `${tag} card width ${L.cardW}`);
    assert.ok(L.title.right - L.title.left <= 760, `${tag} title width`);
  }
});

test('menu layout at 1920x1080 keeps the composition: plaque just under the cards, air above the hint', () => {
  const L = computeMenuLayout(1920, 1080);
  assert.ok(L.plaque.top - L.cards.bottom <= 24);
  assert.ok(L.footer.top - L.plaque.bottom >= 60);
  assert.equal(L.cardW, 272);
});

test('pause and game-over layouts keep the cards clear of the HUD, dock, pebble and rim', () => {
  for (const [w, h] of TARGET_VIEWPORTS) {
    const tag = `${w}x${h}`;
    const P = computePauseLayout(w, h);
    for (const b of P.hud) assertApart(P.cards, b, `${tag} pause cards/hud`);
    assert.ok(P.cards.bottom <= rimTop(P.cards, w, h), `${tag} pause cards over the rim`);
    for (const classic of [true, false]) {
      const G = computeGameOverLayout(w, h, classic);
      assertApart(G.cards, G.pebble, `${tag} gameover cards/pebble`);
      if (G.dock) {
        assertApart(G.cards, G.dock, `${tag} gameover cards/dock`);
        assertApart(G.pebble, G.dock, `${tag} gameover pebble/dock`);
      }
      assert.ok(G.cards.bottom <= rimTop(G.cards, w, h), `${tag} gameover cards over the rim`);
      assert.ok(G.cards.left >= 0 && G.cards.right <= w, `${tag} gameover cards on screen`);
    }
  }
});

test('HUD fragments never collide at 1024 px wide', () => {
  for (const h of [640, 768]) {
    const P = computePauseLayout(1024, h);
    const [score, lives, pebble] = P.hud;
    assertApart(score, lives, `score/lives @${h}`);
    assertApart(lives, pebble, `lives/pebble @${h}`);
  }
});
