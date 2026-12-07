import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boxesOverlap,
  computeLandingLayout,
  computeMenuLayout,
  LANDING_BEVEL_PX,
  LANDING_QR_MIN,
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
  test(`landing layout fits ${w}x${h}: nothing overlaps, everything above the rim, QR scannable`, () => {
    const L = computeLandingLayout(w, h);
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
      for (let j = i + 1; j < stack.length; j++) {
        assert.ok(!boxesOverlap(b, stack[j][1]), `${name} overlaps ${stack[j][0]}`);
      }
    }

    // QR: big enough, ≥ 18 px quiet zone, plate and status on the stone's top face
    assert.ok(L.qrPx >= LANDING_QR_MIN, `qr ${L.qrPx}`);
    assert.ok(L.quietPx >= 18);
    assert.equal(L.plate.right - L.plate.left, L.qrPx + 2 * (L.quietPx + LANDING_BEVEL_PX));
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

test('landing QR is larger on a 1080p screen than on a short 640 px one', () => {
  assert.ok(computeLandingLayout(1920, 1080).qrPx > computeLandingLayout(1024, 640).qrPx);
});
