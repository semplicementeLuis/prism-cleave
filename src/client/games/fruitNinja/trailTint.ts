import { COMBO_SLICE_COLOR, type TrailPoint, type WorldEvent } from './types.js';

/*
 * Blade trail colour (spec §4.5): reflected starlight, cold white with a pale-blue glow. Once the
 * current stroke cuts a fruit, the rest of that stroke takes the fruit's colour. Pure and
 * renderer-only: it reads the frame's `slice` events and never touches gameplay.
 */

export const BLADE_CORE = '#e9efff';
export const BLADE_GLOW = 'rgba(160,200,255,0.9)';

/** Trail points with `fromMs <= timeMs <= toMs` take `color` (toMs is Infinity while the stroke goes on). */
export interface TintMark {
  fromMs: number;
  toMs: number;
  color: string;
}

export interface TrailTintState {
  /** A stroke was going on last frame. */
  live: boolean;
  marks: readonly TintMark[];
}

export const EMPTY_TRAIL_TINT: TrailTintState = Object.freeze({ live: false, marks: Object.freeze([]) as readonly TintMark[] });

/** Marks of finished strokes are dropped this long after the stroke ended (the trail fades in 165 ms). */
const KEEP_MS = 220;

/**
 * Whether a stroke is going on: the last trail point is a slashing one. A still blade can let all
 * its points age out mid-stroke; then the controller's own slashing flag decides.
 */
export function strokeLiveFrom(trail: readonly TrailPoint[], controllerSlashing: boolean): boolean {
  return trail.length > 0 ? trail[trail.length - 1].slashing : controllerSlashing;
}

/** Advance one frame. Returns a new state; `prev` is never mutated. */
export function stepTrailTint(
  prev: TrailTintState,
  strokeLive: boolean,
  events: readonly WorldEvent[],
  nowMs: number,
): TrailTintState {
  let marks: TintMark[] = prev.marks.slice();
  // the stroke ended: its marks stop here, so the next stroke starts cold white
  if (prev.live && !strokeLive) {
    marks = marks.map((m) => (m.toMs === Infinity ? { ...m, toMs: nowMs } : m));
  }
  if (strokeLive) {
    for (const ev of events) {
      if (ev.type !== 'slice' || ev.color === COMBO_SLICE_COLOR) continue;
      marks.push({ fromMs: nowMs, toMs: Infinity, color: ev.color });
    }
  }
  marks = marks.filter((m) => m.toMs >= nowMs - KEEP_MS);
  return { live: strokeLive, marks };
}

/** The fruit colour of a trail point, or null for the plain cold-white blade. The latest hit wins. */
export function trailTintAt(state: TrailTintState, timeMs: number): string | null {
  for (let i = state.marks.length - 1; i >= 0; i--) {
    const m = state.marks[i];
    if (timeMs >= m.fromMs && timeMs <= m.toMs) return m.color;
  }
  return null;
}
