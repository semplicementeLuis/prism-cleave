import { renderRockSprite, type RockSprite, type RockSpec } from './rockSprite.js';

/** Bake widths are quantized so a resize drag does not re-bake on every pixel; blits scale to the exact size. */
export const BAKE_STEP_PX = 8;
/** A new bake size must hold this long before it is baked (the old sprite is blitted, scaled, meanwhile). */
export const SETTLE_MS = 150;

export function quantizeWidth(widthPx: number, step = BAKE_STEP_PX): number {
  return Math.max(step, Math.round(widthPx / step) * step);
}

/** Small LRU map: a hit refreshes the entry; inserting past `max` evicts the least recently used. */
export class LruCache<K, V> {
  private map = new Map<K, V>();
  constructor(readonly max: number) {}

  get size(): number { return this.map.size; }

  get(key: K): V | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  has(key: K): boolean { return this.map.has(key); }

  set(key: K, value: V): V {
    this.map.delete(key);
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as K);
    this.map.set(key, value);
    return value;
  }
}

/**
 * Debounces a bake key per slot: a key that is not cached yet is only adopted once it has been
 * requested continuously for `settleMs`; until then the slot keeps serving its previous key.
 * The first key of a slot (nothing to show yet) is adopted at once.
 */
export class SettledKeys {
  private slots = new Map<string, { cur: string; pend: string | null; since: number }>();
  constructor(private readonly settleMs = SETTLE_MS) {}

  pick(slot: string, key: string, nowMs: number, cached: boolean): string {
    const s = this.slots.get(slot);
    if (!s) {
      this.slots.set(slot, { cur: key, pend: null, since: nowMs });
      return key;
    }
    if (key === s.cur || cached) {
      s.cur = key;
      s.pend = null;
      return key;
    }
    if (s.pend !== key) {
      s.pend = key;
      s.since = nowMs;
    }
    if (nowMs - s.since >= this.settleMs) {
      s.cur = key;
      s.pend = null;
    }
    return s.cur;
  }
}

/** Rock sprite scales are quantized to this step (device px per rock unit) before baking. */
const SCALE_STEP = 1 / 32;

/**
 * One HUD rock sprite whose bake follows the viewport, debounced like the cards: a new scale is
 * baked only once it has been requested for SETTLE_MS; meanwhile the previous sprite is returned
 * (callers blit it at the exact on-screen size, so it just scales).
 */
export class SettledRockSprite {
  private settle = new SettledKeys();
  private cur: RockSprite | null = null;
  private curKey = '';

  get(spec: RockSpec, unitScale: number, dpr: number, nowMs: number, decorate?: (s: RockSprite) => void): RockSprite {
    const scale = Math.max(SCALE_STEP, Math.round((unitScale * dpr) / SCALE_STEP) * SCALE_STEP);
    const want = scale.toFixed(4);
    const key = this.cur ? this.settle.pick('s', want, nowMs, want === this.curKey) : want;
    if (!this.cur || key !== this.curKey) {
      this.curKey = key;
      this.settle.pick('s', key, nowMs, true);
      const s = renderRockSprite(spec, Number(key));
      decorate?.(s);
      this.cur = s;
    }
    return this.cur;
  }
}
