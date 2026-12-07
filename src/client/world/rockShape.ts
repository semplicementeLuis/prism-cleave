import { mulberry32 } from './random.js';

export type Vec2 = [number, number];

export interface OutlineSpec {
  cx: number;
  cy: number;
  w: number;
  h: number;
  seed: number;
  jag: number;
  points: number;
  /** Superellipse exponents (default 0.45 / 0.7); smaller = squarer corners. */
  ex?: number;
  ey?: number;
}

export function roughOutline(spec: OutlineSpec): Vec2[] {
  const rng = mulberry32(spec.seed);
  const out: Vec2[] = [];
  for (let i = 0; i < spec.points; i++) {
    const a = (i / spec.points) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const j = 1 + (rng() - 0.5) * 2 * spec.jag;
    out.push([
      spec.cx + Math.sign(c) * Math.abs(c) ** (spec.ex ?? 0.45) * (spec.w / 2) * j,
      spec.cy + Math.sign(s) * Math.abs(s) ** (spec.ey ?? 0.7) * (spec.h / 2) * j,
    ]);
  }
  return out;
}
