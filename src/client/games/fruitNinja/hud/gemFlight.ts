import type { Rng } from '../../../world/random.js';

export type GemMode = 'set' | 'eject' | 'gone' | 'rise';
/** Positions are rock-local offsets from the socket centre (rock space is 400 units wide). */
export interface GemState {
  mode: GemMode; t: number; x: number; y: number; vx: number; vy: number;
  rotDeg: number; vrDeg: number; scale: number; opacity: number; fromY: number; fromX: number;
}

export const GEM_EJECT_SEC = 1.5;
export const GEM_RISE_SEC = 0.8;
export const GEM_RISE_STAGGER_SEC = 0.14;
export const GEM_PULL = 760;

export function newGem(): GemState {
  return { mode: 'set', t: 0, x: 0, y: 0, vx: 0, vy: 0, rotDeg: 0, vrDeg: 0, scale: 1, opacity: 1, fromY: 0, fromX: 0 };
}

/** Indices of gems to eject, rightmost first. */
export function gemsToEject(prevLives: number, nextLives: number): number[] {
  const out: number[] = [];
  for (let i = prevLives - 1; i >= nextLives; i--) out.push(i);
  return out;
}

export function ejectGem(g: GemState, index: number, count: number, rng: Rng): void {
  g.mode = 'eject'; g.t = 0; g.x = 0; g.y = 0;
  g.vx = (index - (count - 1) / 2) * 55 + (rng() - 0.5) * 60;
  g.vy = -240;
  g.vrDeg = (rng() - 0.5) * 720;
  g.rotDeg = 0; g.scale = 1; g.opacity = 1;
}

export function riseGem(g: GemState, delaySec: number, fromY: number, fromX: number): void {
  g.mode = 'rise'; g.t = -delaySec; g.fromY = fromY; g.fromX = fromX;
  g.x = fromX; g.y = fromY; g.vx = 0; g.vy = 0; g.vrDeg = 0;
  g.rotDeg = 180; g.scale = 0.45; g.opacity = 0;
}

const C1 = 1.5, C3 = C1 + 1;
const easeOutBack = (p: number): number => 1 + C3 * (p - 1) ** 3 + C1 * (p - 1) ** 2;

export function stepGem(g: GemState, dtSec: number): 'vanished' | 'settled' | null {
  if (g.mode === 'eject') {
    g.t += dtSec;
    g.vy += GEM_PULL * dtSec;
    g.x += g.vx * dtSec; g.y += g.vy * dtSec;
    g.rotDeg += g.vrDeg * dtSec;
    g.scale = g.t < 0.18 ? 1 + g.t * 1.4 : Math.max(0.22, 1.25 - (g.t - 0.18) * 0.62);
    g.opacity = g.t < 0.8 ? 1 : Math.max(0, 1 - (g.t - 0.8) / (GEM_EJECT_SEC - 0.8));
    if (g.t >= GEM_EJECT_SEC) { g.mode = 'gone'; g.opacity = 0; return 'vanished'; }
    return null;
  }
  if (g.mode === 'rise') {
    g.t += dtSec;
    const p = Math.min(1, Math.max(0, g.t / GEM_RISE_SEC));
    if (g.t >= GEM_RISE_SEC) {
      g.mode = 'set'; g.t = 0; g.x = 0; g.y = 0; g.vx = 0; g.vy = 0;
      g.rotDeg = 0; g.vrDeg = 0; g.scale = 1; g.opacity = 1;
      return 'settled';
    }
    g.y = g.fromY * (1 - easeOutBack(p));
    g.x = g.fromX * (1 - p);
    g.scale = 0.45 + 0.55 * p;
    g.opacity = Math.min(1, 3 * p);
    g.rotDeg = (1 - p) * 180;
  }
  return null;
}
