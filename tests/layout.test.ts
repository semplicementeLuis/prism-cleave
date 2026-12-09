import assert from 'node:assert/strict';
import test from 'node:test';
import type { SoundEngine } from '../src/client/audio/soundEngine.js';
import { FruitNinjaEngine } from '../src/client/games/fruitNinja/engine.js';
import {
  boxesOverlap,
  computeGameOverLayout,
  computeMenuLayout,
  computePauseLayout,
  FOOTER_FONT_PX,
  labHintMaxW,
  labInfoPx,
  PLAQUE_H,
  PLAQUE_W,
  relayoutCards,
  TARGET_VIEWPORTS,
  type Box,
} from '../src/client/games/fruitNinja/layout.js';
import { menuCardFootprint, menuCardRect, type FruitEntity, type GameHudSnapshot, type MenuAction } from '../src/client/games/fruitNinja/types.js';
import fs from 'node:fs';
import type { ControllerState } from '../src/client/input/controllerPipeline.js';
import { buildRimTeeth } from '../src/client/world/sky.js';
import { audioPebbleBox, audioPebbleSlot, mouseLabelBox, mouseLabelVisible, MOUSE_LABEL_PX } from '../src/client/games/fruitNinja/hud/audioPebble.js';
import { pausePebbleBox } from '../src/client/games/fruitNinja/hud/pausePebble.js';
import { uiScale } from '../src/client/world/rockSprite.js';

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

/* ---------------- fix round 1 ---------------- */

type EngineInternals = { triggerGameOver(): void };

/** Real geometry: the union of the engine's card footprints (as the renderer draws them, settled). */
function entityCards(entities: FruitEntity[]): Box {
  const b: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const e of entities) {
    const r = menuCardRect(e, Number.POSITIVE_INFINITY, 1);
    assert.ok(r, `card ${e.menuAction} has a rect`);
    const f = menuCardFootprint(r!);
    b.left = Math.min(b.left, f.x); b.top = Math.min(b.top, f.y);
    b.right = Math.max(b.right, f.x + f.w); b.bottom = Math.max(b.bottom, f.y + f.h);
  }
  return b;
}

function assertRowMatches(entities: FruitEntity[], L: { startX: number; stepX: number; cy: number; cardW: number; radius: number }, tag: string): void {
  entities.forEach((e, i) => {
    assert.ok(Math.abs(e.anchorX! - (L.startX + i * L.stepX)) < 1e-6, `${tag} x[${i}]`);
    assert.ok(Math.abs(e.anchorY! - L.cy) < 1e-6, `${tag} y[${i}]`);
    assert.equal(e.menuCardWidth, L.cardW, `${tag} width[${i}]`);
    assert.ok(e.radius <= L.radius + 1e-6 && e.radius >= L.radius * 0.94 - 1e-6, `${tag} radius[${i}]`);
  });
}

test('engine cards are exactly the shared layout (menu, pause, game over; spawned and after resize)', () => {
  withStorage(() => {
    for (const [w, h] of TARGET_VIEWPORTS) {
      const tag = `${w}x${h}`;
      // spawned at this size (fresh engine) and re-laid out into it (from another size)
      for (const from of [[w, h], [1600, 900]] as const) {
        const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {} });
        const at = (fn: () => void) => { engine.resize(from[0], from[1]); fn(); engine.resize(w, h); };
        let t = 1000;
        const step = () => engine.update(0.016, (t += 16), idle, false, false);

        at(() => engine.enterMenu());
        const menu = step().entities;
        const M = computeMenuLayout(w, h);
        assertRowMatches(menu, M, `${tag} menu`);
        const real = entityCards(menu);
        assertApart(real, M.plaque, `${tag} real cards/plaque`);
        assertApart(real, M.title, `${tag} real cards/title`);
        assertApart(real, M.footer, `${tag} real cards/footer`);
        assert.equal(engine.getMenuPlaque()!.top, M.plaqueTop);

        engine.startGame('classic');
        at(() => engine.pauseGame());
        assertRowMatches(step().entities, computePauseLayout(w, h), `${tag} pause`);
        for (const b of computePauseLayout(w, h).hud) assertApart(entityCards(step().entities), b, `${tag} real pause/hud`);

        for (const mode of ['classic', 'zen'] as const) {
          engine.startGame(mode);
          at(() => (engine as unknown as EngineInternals).triggerGameOver());
          const G = computeGameOverLayout(w, h, mode === 'classic');
          const cards = step().entities;
          assertRowMatches(cards, G, `${tag} gameover ${mode}`);
          if (G.dock) assertApart(entityCards(cards), G.dock, `${tag} real gameover/dock`);
        }
      }
    }
  });
});

test('menu plaque: 20 px of air above the footer hint everywhere, never scaled below 1 (text >= 14 px)', () => {
  for (const [w, h] of TARGET_VIEWPORTS) {
    const L = computeMenuLayout(w, h);
    assert.ok(L.footer.top - L.plaque.bottom >= 20 - 1e-9, `${w}x${h} air ${L.footer.top - L.plaque.bottom}`);
    assert.ok(L.plaqueScale >= 1, `${w}x${h} scale ${L.plaqueScale}`);
    assert.ok(Math.abs(L.plaque.bottom - L.plaque.top - PLAQUE_H * L.plaqueScale) < 1e-9);
    assert.ok(L.plaque.right - L.plaque.left <= PLAQUE_W * L.plaqueScale + 1e-9);
  }
  // the DOM plaque takes its box from the same constants and its text sizes fit that box
  const host = fs.readFileSync(new URL('../src/client/pages/HostPage.tsx', import.meta.url), 'utf8');
  assert.match(host, /'--plaque-h': `\$\{PLAQUE_H\}px`/);
  assert.match(host, /'--plaque-max-w': `\$\{PLAQUE_W\}px`/);
  const css = fs.readFileSync(new URL('../src/client/styles.css', import.meta.url), 'utf8');
  const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
  assert.match(rule('.menu-leaderboard-plaque'), /height: var\(--plaque-h/);
  assert.match(rule('.menu-leaderboard-plaque'), /max-width: var\(--plaque-max-w/);
  for (const sel of ['.plaque-eyebrow', '.plaque-champion', '.plaque-kbd']) {
    const px = Number(/font-size: ([\d.]+)px/.exec(rule(sel))?.[1]);
    assert.ok(px >= 14, `${sel} ${px}px`);
  }
  // fixed height: padding 18 + 26, eyebrow line 20, gap 3, champion line 18
  const lh = (sel: string) => Number(/line-height: ([\d.]+)px/.exec(rule(sel))?.[1]);
  assert.ok(18 + 26 + lh('.plaque-eyebrow') + 3 + lh('.plaque-champion') <= PLAQUE_H);
});

test('a menu resize sends nothing to the phone: no HUD emit, the plaque is read locally', () => {
  withStorage(() => {
    const sent: GameHudSnapshot[] = [];
    const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {}, onHudChange: (h) => sent.push(h) });
    engine.resize(1920, 1080);
    sent.length = 0;
    const before = engine.getMenuPlaque()!.top;
    for (let i = 0; i < 30; i++) engine.resize(1920 - i * 20, 1080 - i * 12);
    assert.equal(sent.length, 0);
    assert.notEqual(engine.getMenuPlaque()!.top, before);
    assert.ok(!('plaque' in engine.getHudSnapshot()), 'the HUD snapshot carries no layout');
  });
});

test('closing the leaderboard (refreshActiveOrbs) keeps the cards, no re-creation', () => {
  withStorage(() => {
    const engine = new FruitNinjaEngine(noopSound, { onFeedback: () => {} });
    engine.resize(1280, 720);
    const ids = engine.update(0.016, 5000, idle, false, false).entities.map((e) => [e.id, e.spawnedAtMs]);
    engine.refreshActiveOrbs();
    assert.deepEqual(engine.update(0.016, 5016, idle, false, false).entities.map((e) => [e.id, e.spawnedAtMs]), ids);
  });
});

/* ---------------- Task 11: top-left audio pebble + mouse-mode label ---------------- */

test('audio pebble: the gear pebble\'s twin (same size), top-left; hidden while playing', () => {
  for (const [w, h] of TARGET_VIEWPORTS) {
    const ui = uiScale(w, h);
    const gear = pausePebbleBox(w, ui);
    const a = audioPebbleBox(w, ui, 'corner');
    assert.equal(a.w, gear.w);
    assert.equal(a.h, gear.h);
    assert.equal(a.y, gear.y);
    assert.equal(a.x, w - gear.x - gear.w, `${w}x${h} mirrored margin`);
  }
  assert.equal(audioPebbleSlot('playing'), 'hidden');
  assert.equal(audioPebbleSlot('paused'), 'score');
  assert.equal(audioPebbleSlot('gameover'), 'score');
  for (const p of ['menu', 'lab']) assert.equal(audioPebbleSlot(p), 'corner');
  assert.equal(mouseLabelVisible('menu', true), true);
  assert.equal(mouseLabelVisible('gameover', true), false);
  assert.equal(mouseLabelVisible('menu', false), false);
  assert.equal(mouseLabelVisible('playing', true), false);
  assert.equal(mouseLabelVisible('paused', true), false);
  assert.ok(MOUSE_LABEL_PX >= 14);
});

test('menu layout: audio pebble and mouse label never touch the title, cards, plaque or gear pebble', () => {
  for (const [w, h] of TARGET_VIEWPORTS) {
    const L = computeMenuLayout(w, h);
    const tag = `${w}x${h}`;
    const ui = uiScale(w, h);
    const a = audioPebbleBox(w, ui, 'corner');
    const m = mouseLabelBox(w, ui);
    // the layout's boxes are the real ones, padded for float / hover
    assert.ok(L.audio.left <= a.x && L.audio.right >= a.x + a.w && L.audio.top <= a.y && L.audio.bottom >= a.y + a.h, `${tag} audio box`);
    assert.ok(L.mouseLabel.left <= m.x && L.mouseLabel.right >= m.x + m.w && L.mouseLabel.bottom >= m.y + m.h, `${tag} label box`);
    assert.ok(L.mouseLabel.top >= L.audio.top, `${tag} label under the pebble`);
    for (const [name, b] of [['title', L.title], ['cards', L.cards], ['plaque', L.plaque], ['gear', L.pebble], ['footer', L.footer]] as const) {
      assertApart(L.audio, b, `${tag} audio/${name}`);
      assertApart(L.mouseLabel, b, `${tag} mouse label/${name}`);
    }
    assert.ok(m.x >= 0 && m.y + m.h <= h, `${tag} label on screen`);
  }
});

test('pause and game over: the audio pebble keeps clear of the HUD, cards, dock and gear pebble', () => {
  for (const [w, h] of TARGET_VIEWPORTS) {
    const tag = `${w}x${h}`;
    const P = computePauseLayout(w, h);
    const [score, lives, gear, audio] = P.hud;
    assert.ok(audio, `${tag} pause reserves the audio pebble`);
    assertApart(audio, score, `${tag} pause audio/score`);
    assertApart(audio, lives, `${tag} pause audio/lives`);
    assertApart(audio, gear, `${tag} pause audio/gear`);
    assertApart(audio, P.cards, `${tag} pause audio/cards`);
    for (const classic of [true, false]) {
      const G = computeGameOverLayout(w, h, classic);
      for (const [name, b] of [['audio', G.audio], ['label', G.mouseLabel]] as const) {
        assertApart(b, G.cards, `${tag} gameover ${name}/cards`);
        assertApart(b, G.pebble, `${tag} gameover ${name}/gear`);
        if (G.dock) assertApart(b, G.dock, `${tag} gameover ${name}/dock`);
      }
    }
  }
});

test('Sensor Lab info text is >= 14 px at every target viewport (uiScale floor 0.78 included)', () => {
  for (const s of [0.78, 0.9, 1, 1.2]) assert.ok(labInfoPx(s) >= 14, `labInfoPx(${s})=${labInfoPx(s)}`);
  assert.ok(labInfoPx(1.2) >= 15, 'grows with the ui scale at 1080p and up');
});

test('Sensor Lab footer hint is width-capped and never squeezed below 14 px for its ~700 px label', () => {
  for (const [w] of TARGET_VIEWPORTS) {
    const maxW = labHintMaxW(w);
    assert.ok(maxW <= w * 0.84 + 1e-9, `fits inside ${w}`);
    assert.ok(maxW <= 760, 'capped');
    // the drawn hint scales by min(1, maxW / bakedW): the long lab label bakes at about 720 px
    assert.ok(FOOTER_FONT_PX * Math.min(1, maxW / 720) >= 14, `legible at ${w}`);
  }
  assert.equal(labHintMaxW(3440), 760);
});

test('leaderboard dock and modal: information text is >= 14 px with alpha >= 0.6 (eyebrow and TU tag are ornament)', () => {
  const css = fs.readFileSync(new URL('../src/client/styles.css', import.meta.url), 'utf8');
  const lb = css.slice(css.indexOf('CARVED BASALT STONE LEADERBOARD'));
  const rule = (sel: string) => {
    const a = lb.indexOf(`\n${sel} {`);
    assert.ok(a >= 0, `missing ${sel}`);
    return lb.slice(a, lb.indexOf('}', a));
  };
  const px = (sel: string) => Number(/font-size: ([\d.]+)px/.exec(rule(sel))?.[1]);
  const info = [
    '.dock-save-label', '.dock-save-summary', '.record-save-btn', '.record-saved-badge', '.record-save-error',
    '.leaderboard-empty', '.rank-badge-std', '.leaderboard-name', '.leaderboard-meta', '.leaderboard-score span',
    '.leaderboard-footer', '.leaderboard-refresh-btn',
  ];
  for (const sel of info) {
    assert.ok(px(sel) >= 14, `${sel} ${px(sel)}px`);
    const a = /color: rgba\([^)]*,\s*([\d.]+)\)/.exec(rule(sel))?.[1];
    if (a !== undefined) assert.ok(Number(a) >= 0.6, `${sel} alpha ${a}`);
  }
  assert.ok(px('.dock-save-summary strong') >= 15, 'own score');
  assert.ok(px('.record-name-input') >= 15, 'name input');
});
