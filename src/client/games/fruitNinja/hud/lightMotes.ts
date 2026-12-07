import type { Rng } from '../../../world/random.js';
import { rgba } from '../../../ui/gemMath.js';

export interface Mote {
  x0: number; y0: number;
  cx: number; cy: number;
  tx: number; ty: number;
  t: number; dur: number;
  color: string; points: number;
}

const MOTE_COUNT = 5;
const STAGGER = 0.06;

export function motePosition(m: Mote): { x: number; y: number } {
  if (m.t < 0) return { x: m.x0, y: m.y0 };
  if (m.t >= m.dur) return { x: m.tx, y: m.ty };
  const u = m.t / m.dur;
  const s = u * u * (3 - 2 * u);
  const a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, c = s * s;
  return { x: a * m.x0 + b * m.cx + c * m.tx, y: a * m.y0 + b * m.cy + c * m.ty };
}

export class LightMotes {
  private motes: Mote[] = [];

  spawn(from: { x: number; y: number }, to: { x: number; y: number }, color: string, points: number, rng: Rng): void {
    const base = Math.floor(points / MOTE_COUNT);
    const extra = points - base * MOTE_COUNT;
    for (let k = 0; k < MOTE_COUNT; k++) {
      this.motes.push({
        x0: from.x, y0: from.y,
        cx: (from.x + to.x) / 2 + (rng() - 0.5) * 0.3 * Math.abs(to.x - from.x),
        cy: Math.min(from.y, to.y) - (0.1 + rng() * 0.2) * Math.abs(to.y - from.y),
        tx: to.x, ty: to.y,
        t: -STAGGER * k,
        dur: 0.65 + rng() * 0.25,
        color,
        points: base + (k < extra ? 1 : 0),
      });
    }
  }

  step(dtSec: number): Array<{ points: number; fromX: number; fromY: number }> {
    const arrivals: Array<{ points: number; fromX: number; fromY: number }> = [];
    const live: Mote[] = [];
    for (const m of this.motes) {
      m.t += dtSec;
      if (m.t >= m.dur) arrivals.push({ points: m.points, fromX: m.x0, fromY: m.y0 });
      else live.push(m);
    }
    this.motes = live;
    return arrivals;
  }

  clear(): number {
    let sum = 0;
    for (const m of this.motes) sum += m.points;
    this.motes = [];
    return sum;
  }

  draw(ctx: CanvasRenderingContext2D, scale: number): void {
    const r = 9 * scale;
    for (const m of this.motes) {
      if (m.t < 0) continue;
      const { x, y } = motePosition(m);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255, 255, 255, 1)');
      g.addColorStop(0.7, rgba(m.color, 0.8));
      g.addColorStop(1, rgba(m.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
