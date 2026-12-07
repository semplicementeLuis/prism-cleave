import { CARD_FRUIT_FRAC, CARD_HOVER_SCALE, menuCardRect, type FruitEntity, type MenuCardRect } from '../games/fruitNinja/types.js';
import { hexToRgb, rgba } from '../ui/gemMath.js';
import { FloatBody, HUD_FLOATS, type FloatParams } from './floatBody.js';
import { KEY_LIGHT } from './palette.js';
import { mulberry32 } from './random.js';
import { crystalPoint, deviceRatio, drawEngraved, fontsEpoch, FONT_SERIF, FONT_UI, measureTracked, renderRockSprite } from './rockSprite.js';

/*
 * Half-geode mode cards: basalt outside, a druse-lined cavity holding the 3D fruit, the labels
 * engraved on the lower lip. Body + lining + labels are baked once; a frame only blits them and
 * paints the cavity glow. Float, parallax and hover zoom are drawing-only (hitboxes untouched).
 */

const ICE = '#8fe3ff';
const GLOW_IDLE = 0.35;
const GLOW_HOVER = 0.7;
/** Lab "MENU" orb: a small geode, `COMPACT_W × radius` wide. */
const COMPACT_W = 3.6;
/** Pointer parallax of the cards, damped so the cavity stays around its (non-parallaxed) fruit. */
const CARD_PARALLAX = 0.4;

const SPLIT_SEC = 0.6;
const SPLIT_DRIFT_PX = 60;
const SPLIT_SPIN_DEG = 25;
const FADE_SEC = 0.3;
const REDUCED_FADE_SEC = 0.2;

export interface CardView { parX: number; parY: number; motion: number; viewportW: number }

/** Card geometry in card units (CSS px), origin at the sprite's top-left. */
interface Geo { w: number; h: number; thick: number; cx: number; cy: number; rx: number; ry: number; lipTop: number; lipBottom: number }

function geometry(w: number, h: number): Geo {
  const thick = Math.max(8, w * 0.05);
  const cy = h * CARD_FRUIT_FRAC;
  const ry = w * 0.3;
  return { w, h, thick, cx: w / 2, cy, rx: w * 0.34, ry, lipTop: cy + ry + 4, lipBottom: h - thick - 4 };
}

function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function canvasOf(wCss: number, hCss: number, dpr: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(wCss * dpr));
  c.height = Math.max(1, Math.ceil(hCss * dpr));
  const g = c.getContext('2d');
  g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [c, g];
}

function cavityOutline(g: Geo, seed: number): Array<[number, number]> {
  const rng = mulberry32(seed);
  const n = 40;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const j = 1 + (rng() - 0.5) * 0.12;
    out.push([g.cx + Math.cos(a) * g.rx * j, g.cy + Math.sin(a) * g.ry * j]);
  }
  return out;
}

function trace(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

/** Bake the half-geode body: basalt rock, dark cavity, druse lining, cut rim. */
function bakeBody(w: number, color: string, dpr: number): HTMLCanvasElement {
  const h = w * 1.3;
  const g = geometry(w, h);
  const seed = hashStr(color) ^ Math.round(w);
  const sprite = renderRockSprite(
    {
      vw: w,
      vh: h,
      thickness: g.thick,
      outline: { cx: w / 2, cy: (h - g.thick) / 2 + 1, w: (w - 4) / 1.05, h: (h - g.thick - 4) / 1.05, seed: seed % 997, jag: 0.05, points: 40 },
    },
    dpr,
  );
  const ctx = sprite.canvas.getContext('2d');
  if (!ctx) return sprite.canvas;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cav = cavityOutline(g, seed + 1);

  ctx.save();
  trace(ctx, cav);
  ctx.clip();
  // hollow: the far (lower-right) wall faces the star, the overhung upper-left wall is in shadow
  const floor = ctx.createRadialGradient(g.cx + g.rx * 0.2, g.cy + g.ry * 0.3, 0, g.cx, g.cy, g.rx * 1.2);
  floor.addColorStop(0, mixHex('#2a2140', color, 0.18));
  floor.addColorStop(0.7, '#130e20');
  floor.addColorStop(1, '#07050c');
  ctx.fillStyle = floor;
  ctx.fillRect(g.cx - g.rx * 1.2, g.cy - g.ry * 1.2, g.rx * 2.4, g.ry * 2.4);

  // druse: three ranks of inward crystal points, quartz at the rim, amethyst tinted by the mode deeper in
  const rng = mulberry32(seed + 2);
  const s = (w / 200) * 0.85;
  const deep = mixHex('#9a7bff', color, 0.35);
  for (let m = 2; m >= 0; m--) {
    ctx.globalAlpha = 0.9 - m * 0.2;
    for (const [px, py] of cav) {
      const a = Math.atan2((py - g.cy) / g.ry, (px - g.cx) / g.rx);
      crystalPoint(
        ctx,
        px - Math.cos(a) * m * 4 * s,
        py - Math.sin(a) * m * 4 * s,
        (4 + rng() * 4) * s,
        (10 + rng() * 16 - m * 3) * s,
        a - Math.PI / 2 + (rng() - 0.5) * 0.5,
        m === 0 ? '#d9cfff' : deep,
      );
    }
  }
  ctx.globalAlpha = 1;
  const shade = ctx.createLinearGradient(g.cx - g.rx, g.cy - g.ry, g.cx + g.rx * 0.6, g.cy + g.ry);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0.6)');
  shade.addColorStop(0.55, 'rgba(0, 0, 0, 0.12)');
  shade.addColorStop(1, rgba(KEY_LIGHT, 0.08));
  ctx.fillStyle = shade;
  ctx.fillRect(g.cx - g.rx * 1.2, g.cy - g.ry * 1.2, g.rx * 2.4, g.ry * 2.4);
  ctx.restore();

  // the cut: dark broken rim, lower-right lip catching the key light
  trace(ctx, cav);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();
  const lip = ctx.createLinearGradient(g.cx - g.rx, g.cy - g.ry, g.cx + g.rx, g.cy + g.ry);
  lip.addColorStop(0, rgba(KEY_LIGHT, 0));
  lip.addColorStop(0.55, rgba(KEY_LIGHT, 0.04));
  lip.addColorStop(1, rgba(KEY_LIGHT, 0.32));
  ctx.save();
  ctx.translate(0.8, 1);
  trace(ctx, cav);
  ctx.strokeStyle = lip;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  return sprite.canvas;
}

/** Bake the lower-lip labels (crop of the card from `lipTop` down). */
function bakeLabels(e: FruitEntity, w: number, dpr: number): HTMLCanvasElement {
  const g = geometry(w, w * 1.3);
  const L = g.lipBottom - g.lipTop;
  const [c, ctx] = canvasOf(w, g.h - g.lipTop, dpr);
  if (!ctx) return c;
  ctx.translate(0, -g.lipTop);
  const k = Math.max(0.7, Math.min(1, w / 272));
  const maxW = w - 28;
  const compact = !e.menuCardWidth;
  if (e.menuTitle) {
    let size = Math.max(14, (compact ? 15 : 22) * k);
    ctx.font = `600 ${size}px ${FONT_SERIF}`;
    const tw = measureTracked(ctx, e.menuTitle, size * 0.16);
    if (tw > maxW) size *= maxW / tw;
    drawEngraved(ctx, e.menuTitle, g.cx, g.lipTop + L * (compact ? 0.55 : 0.36), { font: FONT_SERIF, size, tracking: size * 0.16, lit: true });
  }
  if (e.menuSubtitle && !compact) {
    let size = 15 * k;
    ctx.font = `600 ${size}px ${FONT_UI}`;
    const tw = measureTracked(ctx, e.menuSubtitle, 0.3);
    if (tw > maxW) size *= maxW / tw;
    drawEngraved(ctx, e.menuSubtitle, g.cx, g.lipTop + L * 0.62, { font: FONT_UI, size, tracking: 0.3, lit: false });
  }
  if (e.menuBadge && !compact) {
    let size = 14 * k;
    ctx.font = `600 ${size}px ${FONT_UI}`;
    const tw = measureTracked(ctx, e.menuBadge, size * 0.17);
    if (tw > maxW) size *= maxW / tw;
    drawEngraved(ctx, e.menuBadge, g.cx, g.lipTop + L * 0.88, { font: FONT_UI, size, tracking: size * 0.17, lit: false });
  }
  return c;
}

const MAX_CACHED = 24;
function remember<K, V>(m: Map<K, V>, k: K, v: V): V {
  if (m.size >= MAX_CACHED) m.delete(m.keys().next().value as K);
  m.set(k, v);
  return v;
}

/** Baked half-geode bodies (per width + colour + dpr) and lip labels (per text + width + dpr). */
export class GeodeCardSprites {
  private bodies = new Map<string, HTMLCanvasElement>();
  private labelCache = new Map<string, HTMLCanvasElement>();
  private floats = new Map<number, FloatBody>();

  get(widthPx: number, color: string, dpr: number): HTMLCanvasElement {
    const w = Math.round(widthPx);
    const key = `${w}|${color}|${dpr}`;
    return this.bodies.get(key) ?? remember(this.bodies, key, bakeBody(w, color, dpr));
  }

  labels(e: FruitEntity, widthPx: number, dpr: number): HTMLCanvasElement {
    const w = Math.round(widthPx);
    const key = `${e.menuTitle}|${e.menuCardWidth ? `${e.menuSubtitle}|${e.menuBadge}` : '·'}|${w}|${dpr}|${fontsEpoch()}`;
    return this.labelCache.get(key) ?? remember(this.labelCache, key, bakeLabels(e, w, dpr));
  }

  /** Per-card float: HUD_FLOATS.card with phase + id·1.7. */
  float(id: number): FloatBody {
    let b = this.floats.get(id);
    if (!b) {
      const p: FloatParams = { ...HUD_FLOATS.card, phase: HUD_FLOATS.card.phase + id * 1.7 };
      b = new FloatBody(p);
      if (this.floats.size >= 64) this.floats.clear();
      this.floats.set(id, b);
    }
    return b;
  }
}

/** Where a card (or the lab's compact geode) is drawn, before float and hover. */
export function geodeCardRect(e: FruitEntity, nowMs: number, viewportW: number): MenuCardRect | null {
  const r = menuCardRect(e, nowMs, viewportW);
  if (r || !e.menuAction || e.menuCardWidth) return r;
  const w = e.radius * COMPACT_W;
  const h = w * 1.3;
  const k = Math.max(0, Math.min(1, (nowMs - e.spawnedAtMs) / 300));
  if (k <= 0.001) return null;
  const ax = e.anchorX ?? e.x, ay = e.anchorY ?? e.y;
  return { x: ax - w / 2, y: ay - h * CARD_FRUIT_FRAC, w, h, appear: k };
}

/** Paint a card with its cavity centre at the current origin. */
function paintCard(ctx: CanvasRenderingContext2D, sprites: GeodeCardSprites, e: FruitEntity, w: number, h: number, hover: number, dpr: number): void {
  const g = geometry(w, h);
  const color = e.menuRingColor ?? ICE;
  ctx.drawImage(sprites.get(w, color, dpr), -g.cx, -g.cy, w, h);
  ctx.drawImage(sprites.labels(e, w, dpr), -g.cx, g.lipTop - g.cy, w, h - g.lipTop);
  // the cavity glows in the mode colour; it brightens under the pointer
  const a = GLOW_IDLE + (GLOW_HOVER - GLOW_IDLE) * hover;
  const glow = ctx.createRadialGradient(0, g.ry * 0.12, 0, 0, g.ry * 0.12, g.rx * 1.05);
  glow.addColorStop(0, rgba(color, a));
  glow.addColorStop(0.55, rgba(color, a * 0.4));
  glow.addColorStop(1, rgba(color, 0));
  const op = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = glow;
  ctx.fillRect(-g.rx * 1.05, g.ry * 0.12 - g.rx * 1.05, g.rx * 2.1, g.rx * 2.1);
  ctx.globalCompositeOperation = op;
}

/** Draw one half-geode card on the background canvas (under the 3D fruit). */
export function drawGeodeCard(
  ctx: CanvasRenderingContext2D,
  entity: FruitEntity,
  nowMs: number,
  sprites: GeodeCardSprites,
  view: CardView = { parX: 0, parY: 0, motion: 1, viewportW: 1280 },
): void {
  const r = geodeCardRect(entity, nowMs, view.viewportW);
  if (!r) return;
  const hover = entity.hoverAmount ?? 0;
  const p = sprites.float(entity.id).pose(nowMs * 0.001, view.parX * CARD_PARALLAX, view.parY * CARD_PARALLAX, view.motion);
  const s = 1 + CARD_HOVER_SCALE * hover;
  ctx.save();
  ctx.globalAlpha *= r.appear;
  ctx.translate(r.x + r.w / 2 + p.x, r.y + r.h * CARD_FRUIT_FRAC + p.y);
  if (p.rotDeg) ctx.rotate((p.rotDeg * Math.PI) / 180);
  ctx.scale(s, s);
  paintCard(ctx, sprites, entity, r.w, r.h, hover, deviceRatio());
  ctx.restore();
}

interface Piece { e: FruitEntity; w: number; h: number; x: number; y: number; hover: number; nx: number; ny: number; side: number; age: number; life: number }

/** A cut card splitting in two along the cut, and the other cards of the transition fading out. */
export class CardSplits {
  private pieces: Piece[] = [];
  constructor(private readonly motion = 1) {}

  get active(): boolean { return this.pieces.length > 0; }

  add(entity: FruitEntity, dirX: number, dirY: number): void {
    const len = Math.hypot(dirX, dirY) || 1;
    const nx = -dirY / len, ny = dirX / len;
    if (this.motion <= 0) { this.push(entity, 0, 0, 0, REDUCED_FADE_SEC); return; }
    this.push(entity, nx, ny, 1, SPLIT_SEC);
    this.push(entity, nx, ny, -1, SPLIT_SEC);
  }

  /** A card that left in the same transition without being cut: plain fade. */
  fade(entity: FruitEntity): void {
    this.push(entity, 0, 0, 0, this.motion <= 0 ? REDUCED_FADE_SEC : FADE_SEC);
  }

  private push(e: FruitEntity, nx: number, ny: number, side: number, life: number): void {
    const r = geodeCardRect(e, Number.POSITIVE_INFINITY, 1);
    if (!r) return;
    this.pieces.push({ e, w: r.w, h: r.h, x: r.x + r.w / 2, y: r.y + r.h * CARD_FRUIT_FRAC, hover: e.hoverAmount ?? 0, nx, ny, side, age: 0, life });
  }

  step(dtSec: number): void {
    if (this.pieces.length === 0) return;
    for (const p of this.pieces) p.age += dtSec;
    this.pieces = this.pieces.filter((p) => p.age < p.life);
  }

  draw(ctx: CanvasRenderingContext2D, sprites: GeodeCardSprites): void {
    const dpr = deviceRatio();
    for (const p of this.pieces) {
      const k = p.age / p.life;
      ctx.save();
      ctx.globalAlpha *= Math.max(0, 1 - k) ** (p.side ? 1.4 : 1);
      const drift = p.side * SPLIT_DRIFT_PX * p.age;
      ctx.translate(p.x + p.nx * drift, p.y + p.ny * drift);
      if (p.side) ctx.rotate((p.side * SPLIT_SPIN_DEG * p.age * Math.PI) / 180);
      const s = 1 + CARD_HOVER_SCALE * p.hover;
      ctx.scale(s, s);
      if (p.side) {
        // keep the half on this side of the cut line (through the cavity centre, along the blade)
        const L = Math.max(p.w, p.h) * 2;
        const dx = p.ny, dy = -p.nx; // cut direction
        ctx.beginPath();
        ctx.moveTo(-dx * L, -dy * L);
        ctx.lineTo(dx * L, dy * L);
        ctx.lineTo(dx * L + p.nx * p.side * L, dy * L + p.ny * p.side * L);
        ctx.lineTo(-dx * L + p.nx * p.side * L, -dy * L + p.ny * p.side * L);
        ctx.closePath();
        ctx.clip();
      }
      paintCard(ctx, sprites, p.e, p.w, p.h, p.hover, dpr);
      ctx.restore();
    }
  }
}
