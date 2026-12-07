import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boxesOverlap,
  computeLandingLayout,
  computeMenuLayout,
  fitQrToSlot,
  LANDING_BEVEL_PX,
  LANDING_SLAB_EXP,
  LANDING_SLAB_JAG,
  LANDING_SLAB_THICK,
  stoneSlabOutline,
  TARGET_VIEWPORTS,
  type Box,
} from '../src/client/games/fruitNinja/layout.js';
import { landingPlateMessage, landingQrState, landingStatus } from '../src/client/ui/landingModel.js';

const base = { wsConnected: true, roomId: 'abc', qrDataUrl: 'data:image/png;base64,x', qrFailed: false, graceOver: false };

test('landingQrState: ready only with a socket, a room and the QR for that room', () => {
  assert.equal(landingQrState(base), 'ready');
  assert.equal(landingQrState({ ...base, qrDataUrl: '' }), 'connecting', 'still generating');
  assert.equal(landingQrState({ ...base, roomId: null, qrDataUrl: '' }), 'connecting', 'socket open, waiting for the room');
  assert.equal(landingQrState({ ...base, wsConnected: false, roomId: null, qrDataUrl: '' }), 'connecting', 'first attempt, within grace');
});

test('landingQrState: unreachable when the socket is down after the grace time, or the QR failed', () => {
  assert.equal(landingQrState({ ...base, wsConnected: false, roomId: null, qrDataUrl: '', graceOver: true }), 'unreachable');
  // the server went away later: the old room's QR would point nowhere
  assert.equal(landingQrState({ ...base, wsConnected: false, graceOver: true }), 'unreachable');
  assert.equal(landingQrState({ ...base, qrDataUrl: '', qrFailed: true }), 'unreachable');
});

test('landing status line and plate message per state', () => {
  assert.deepEqual(landingStatus('ready', false), { text: 'In attesa dell’iPhone…', gem: 'pulse' });
  assert.equal(landingStatus('ready', true).gem, 'lit');
  assert.equal(landingStatus('unreachable', false).gem, 'off');
  assert.equal(landingStatus('connecting', false).gem, 'off');
  assert.equal(landingPlateMessage('ready'), null);
  assert.equal(landingPlateMessage('unreachable'), 'Server non raggiungibile');
  assert.equal(typeof landingPlateMessage('connecting'), 'string');
});

/** The point is on the rock top face for the worst-case inward jag (superellipse, as roughOutline). */
function onRock(x: number, y: number, o: { cx: number; cy: number; w: number; h: number }): boolean {
  const a = (o.w / 2) * (1 - LANDING_SLAB_JAG);
  const b = (o.h / 2) * (1 - LANDING_SLAB_JAG);
  const e = 2 / LANDING_SLAB_EXP;
  return Math.abs((x - o.cx) / a) ** e + Math.abs((y - o.cy) / b) ** e <= 1;
}

const corners = (b: Box): Array<[number, number]> => [
  [b.left, b.top],
  [b.right, b.top],
  [b.left, b.bottom],
  [b.right, b.bottom],
];

for (const [w, h] of TARGET_VIEWPORTS) {
  for (const modules of [29, 33, 37]) {
    test(`landing layout fits ${w}x${h} (${modules} modules): one centred column, no overlap, crisp QR`, () => {
      const L = computeLandingLayout(w, h, modules);
      const menu = computeMenuLayout(w, h);
      // the same title slab as the menu: no jump from landing to menu
      assert.deepEqual(L.title, menu.title);
      assert.equal(L.titleVw, menu.titleVw);
      assert.equal(L.titleMid, menu.titleMid);

      const float = 5;
      const slabZone: Box = { left: L.slab.left - float, right: L.slab.right + float, top: L.slab.top - float, bottom: L.slab.bottom + float };
      const stack: Array<[string, Box]> = [
        ['title', L.title],
        ['instruction', L.instruction],
        ['slab', slabZone],
        ['mouse', L.mouse],
      ];
      for (let i = 0; i < stack.length; i++) {
        const [name, b] = stack[i];
        assert.ok(b.left >= 0 && b.right <= w, `${name} inside the width`);
        assert.ok(b.top >= 0 && b.bottom <= h * 0.875, `${name} above the geode rim (${b.bottom} > ${h * 0.875})`);
        // one centred column, like the menu
        assert.ok(Math.abs((b.left + b.right) / 2 - w / 2) <= 1, `${name} centred`);
        if (i > 0) assert.ok(b.top >= stack[i - 1][1].bottom, `${name} below ${stack[i - 1][0]}`);
        for (let j = i + 1; j < stack.length; j++) {
          assert.ok(!boxesOverlap(b, stack[j][1]), `${name} overlaps ${stack[j][0]}`);
        }
      }

      // QR: integer px per module, ≥ 4 px/module, 4-module (≥ 18 px) quiet zone, all of it on the plate
      assert.ok(Number.isInteger(L.qr.ppm) && L.qr.ppm >= 4, `ppm ${L.qr.ppm}`);
      assert.equal(L.qr.qrPx, modules * L.qr.ppm);
      assert.ok(L.qr.quietPx >= 4 * L.qr.ppm && L.qr.quietPx >= 18);
      assert.equal(L.plate.right - L.plate.left, L.qr.innerPx + 2 * LANDING_BEVEL_PX);
      assert.equal(L.plate.bottom - L.plate.top, L.qr.innerPx + 2 * LANDING_BEVEL_PX);
      const o = stoneSlabOutline(L.slab.right - L.slab.left, L.slab.bottom - L.slab.top, LANDING_SLAB_JAG, LANDING_SLAB_THICK);
      for (const [x, y] of [...corners(L.plate), ...corners(L.status)]) {
        assert.ok(onRock(x - L.slab.left, y - L.slab.top, o), `(${x}, ${y}) off the stone`);
      }
      assert.ok(L.status.top >= L.plate.bottom);

      // legible at 1-2 m: text ≥ 14 px, the button a real 44 px target
      assert.ok(L.instructionPx >= 14 && L.statusPx >= 14 && L.mousePx >= 14);
      assert.ok(L.mouse.bottom - L.mouse.top >= 44);
    });
  }
}

test('landing QR is larger on a 1080p screen than on a short 640 px one', () => {
  assert.ok(computeLandingLayout(1920, 1080).qr.qrPx > computeLandingLayout(1024, 640).qr.qrPx);
});

/* ---------------- fix round 1: integer px per module, 4-module quiet zone ---------------- */

test('fitQrToSlot: largest integer px/module that fits, quiet zone ≥ 4 modules and ≥ 18 px, for every slot size', () => {
  for (const modules of [21, 25, 29, 33, 37, 41]) {
    for (let slot = 120; slot <= 520; slot++) {
      const f = fitQrToSlot(slot, modules, 400);
      assert.ok(Number.isInteger(f.ppm) && f.ppm >= 1, `ppm ${f.ppm}`);
      assert.equal(f.qrPx, modules * f.ppm, 'the QR is an exact multiple of its modules');
      assert.ok(f.quietPx >= 4 * f.ppm && f.quietPx >= 18, `quiet ${f.quietPx} for ppm ${f.ppm}`);
      assert.equal(f.innerPx, f.qrPx + 2 * f.quietPx);
      if (modules * 1 + 36 <= slot) {
        assert.ok(f.innerPx <= slot, `${modules} modules in ${slot}: ${f.innerPx} too big`);
        const up = f.ppm + 1;
        const upInner = modules * up + 2 * Math.max(18, 4 * up);
        assert.ok(upInner > slot || modules * up > 400, `ppm ${up} would also fit ${slot}`);
      }
    }
  }
});

test('fitQrToSlot honours the maximum QR side', () => {
  const f = fitQrToSlot(1000, 33, 264);
  assert.equal(f.ppm, 8);
  assert.equal(f.qrPx, 264);
});
