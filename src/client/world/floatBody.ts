export interface FloatParams {
  ampX: number; ampY: number; ampRotDeg: number;
  periodX: number; periodY: number; periodRot: number;
  phase: number; parallaxPx: number;
}
export interface Pose { x: number; y: number; rotDeg: number }

const T = Math.PI * 2;
const MAX_DT = 0.05;
const K_POS = 55, C_POS = 6.5, K_ROT = 48, C_ROT = 5.5;

export function motionScale(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 1;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1;
}

/** Idle float + damped-spring recoil + pointer parallax. */
export class FloatBody {
  private dx = 0; private dy = 0; private dr = 0;
  private vx = 0; private vy = 0; private vr = 0;
  constructor(readonly params: FloatParams) {}

  /** Add an impulse (px/s, px/s, deg/s). Ignored when motion is 0. */
  kick(vx: number, vy: number, vrDeg: number, motion: number): void {
    if (motion <= 0) return;
    this.vx += vx * motion; this.vy += vy * motion; this.vr += vrDeg * motion;
  }

  step(dtSec: number): void {
    let left = Math.max(0, dtSec);
    while (left > 1e-9) {
      const dt = Math.min(left, MAX_DT);
      left -= dt;
      this.vx += (-K_POS * this.dx - C_POS * this.vx) * dt; this.dx += this.vx * dt;
      this.vy += (-K_POS * this.dy - C_POS * this.vy) * dt; this.dy += this.vy * dt;
      this.vr += (-K_ROT * this.dr - C_ROT * this.vr) * dt; this.dr += this.vr * dt;
    }
  }

  pose(tSec: number, parX: number, parY: number, motion: number): Pose {
    if (motion === 0) return { x: 0, y: 0, rotDeg: 0 };
    const p = this.params;
    return {
      x: motion * (p.ampX * Math.sin(T * tSec / p.periodX + p.phase) - parX * p.parallaxPx) + this.dx,
      y: motion * (p.ampY * (Math.sin(T * tSec / p.periodY + p.phase) + 0.35 * Math.sin(T * tSec / (0.43 * p.periodY) + 2 * p.phase)) - parY * p.parallaxPx * 0.6) + this.dy,
      rotDeg: motion * p.ampRotDeg * Math.sin(T * tSec / p.periodRot + p.phase) + this.dr,
    };
  }
}

const fp = (ampY: number, ampX: number, ampRotDeg: number, periodY: number, periodX: number, periodRot: number, parallaxPx: number, phase: number): FloatParams =>
  ({ ampX, ampY, ampRotDeg, periodX, periodY, periodRot, phase, parallaxPx });

// ampY * 1.35 <= 3 (second harmonic headroom)
export const HUD_FLOATS: Record<'lives' | 'score' | 'pause' | 'audio' | 'board' | 'title' | 'card', FloatParams> = {
  lives: fp(2.2, 1.3, 0.35, 7.3, 9.7, 8.3, 7, 0),
  score: fp(2.2, 1.1, 0.5, 6.1, 8.3, 6.9, 6, 1.3),
  pause: fp(1.8, 0.9, 0.9, 5.3, 7.1, 5.9, 5, 2.1),
  // the gear pebble's twin (top-left): same family, never in step with it
  audio: fp(1.7, 0.9, 0.8, 5.9, 7.7, 6.3, 5, 3.4),
  board: fp(2.0, 1.0, 0.4, 8.1, 9.7, 9.1, 5, 0.7),
  title: fp(2.2, 1.2, 0.3, 9.1, 9.5, 9.9, 6, 2.9),
  card: fp(1.6, 0.8, 0.6, 6.7, 8.9, 7.7, 5, 4.2),
};
