import { CARD_FRUIT_FRAC, CARD_HOVER_SCALE, menuCardRect, type FruitEntity, type MenuCardRect } from '../games/fruitNinja/types.js';
import { hexToRgb, rgba } from '../ui/gemMath.js';
import { FloatBody, HUD_FLOATS, type FloatParams } from './floatBody.js';
import { KEY_LIGHT, STONE_BASE } from './palette.js';
import { mulberry32 } from './random.js';
import { roughOutline } from './rockShape.js';
import { deviceRatio, drawEngraved, fontsEpoch, FONT_SERIF, FONT_UI, measureTracked, renderRockSprite } from './rockSprite.js';
import { LruCache, quantizeWidth, SettledKeys } from './spriteCache.js';

/*
 * Half-geode mode cards: basalt outside, a druse-lined hollow holding the 3D fruit, the labels
 * engraved on the lower lip. Body + lining + labels are baked once (width quantized to 8 px,
 * re-bakes debounced while a resize settles, LRU-cached); a frame only blits them, scaled to the
 * exact size, and paints the cavity glow clipped to the hollow. Float, parallax and hover zoom
 * are drawing-only (hitboxes untouched).
 */

const ICE = '#8fe3ff';
const GLOW_IDLE = 0.35;
const GLOW_HOVER = 0.7;
/** Lab "MENU" orb: a small geode, `COMPACT_W × radius` wide. */
const COMPACT_W = 6.0;
/** Pointer parallax of the cards, damped so the cavity stays around its (non-parallaxed) fruit. */
const CARD_PARALLAX = 0.4;
/** Information text floor (spec §2: ≥ 14 px at 1080p), kept on every card width. */
const MIN_INFO_PX = 14.5;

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

type Pt = [number, number];

/**
 * Irregular hollow outline in units of the card width, centred on the cavity centre (0, 0):
 * a 0.34 × 0.30 ellipse broken by a few low-frequency lobes, so it never reads as a circle.
 * Depends on the colour only, so a card keeps its shape across bake widths.
 */
const cavityCache = new Map<string, Pt[]>();
function cavityUnit(color: string): Pt[] {
  const hit = cavityCache.get(color);
  if (hit) return hit;
  const rng = mulberry32(hashStr(color) + 1);
  const ph = [rng(), rng(), rng()].map((v) => v * Math.PI * 2);
  const n = 48;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const j = 1 + 0.08 * Math.sin(2 * a + ph[0]) + 0.055 * Math.sin(3 * a + ph[1]) + 0.035 * Math.sin(5 * a + ph[2]) + (rng() - 0.5) * 0.04;
    out.push([Math.cos(a) * 0.34 * j, Math.sin(a) * 0.3 * j]);
  }
  cavityCache.set(color, out);
  return out;
}

function trace(ctx: CanvasRenderingContext2D, pts: Pt[], k = 1, ox = 0, oy = 0): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const x = ox + pts[i][0] * k, y = oy + pts[i][1] * k;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

interface Crystal { x: number; y: number; len: number; widthK: number; a: number; keyLit: number }

/**
 * One druse crystal: a stubby faceted pyramid from its base (x, y) on the wall, pointing along `a`
 * (roughly into the hollow). Base width = `widthK` (55–75 %) of its length, split
 * along its axis into a light face (towards the top-left key light) and a dark face. No outline.
 * `keyLit` > 0 adds a 1–2 px key-light spark at the tip (upper-left half of the ring only).
 */
function crystal(ctx: CanvasRenderingContext2D, c: Crystal, light: string, dark: string): void {
  const ux = Math.cos(c.a), uy = Math.sin(c.a); // inward
  const vx = -uy, vy = ux; // across
  const hw = c.len * c.widthK * 0.5;
  const tx = c.x + ux * c.len, ty = c.y + uy * c.len;
  // which side of the axis faces the key light (from the top-left: direction (−1, −1))
  const litSide = vx * -0.7071 + vy * -0.7071 >= 0 ? 1 : -1;
  const face = (side: number, fill: string): void => {
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(c.x + vx * hw * side, c.y + vy * hw * side);
    ctx.lineTo(tx, ty);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  face(-litSide, dark);
  face(litSide, light);
  if (c.keyLit > 0) {
    const L = Math.min(2.2, c.len * 0.3);
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - ux * L + vx * litSide * L * 0.5, ty - uy * L + vy * litSide * L * 0.5);
    ctx.lineTo(tx - ux * L * 0.6, ty - uy * L * 0.6);
    ctx.closePath();
    ctx.fillStyle = rgba(KEY_LIGHT, c.keyLit);
    ctx.fill();
  }
}

/** Bake the half-geode body: basalt rock, the hollow with depth, a sparse mode-tinted druse, the cut rim. */
function bakeBody(w: number, color: string, dpr: number): HTMLCanvasElement {
  const h = w * 1.3;
  const g = geometry(w, h);
  const seed = hashStr(color);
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
  const unit = cavityUnit(color);
  const cav: Pt[] = unit.map(([x, y]) => [g.cx + x * w, g.cy + y * w]);
  const R = g.rx * 1.15;

  ctx.save();
  trace(ctx, cav);
  ctx.clip();
  // a lit hollow, not a hole: dark stone at the rim, the mode colour glowing behind the fruit
  ctx.fillStyle = '#100d14';
  ctx.fillRect(g.cx - R, g.cy - R, R * 2, R * 2);
  const back = ctx.createRadialGradient(g.cx, g.cy + g.ry * 0.1, 0, g.cx, g.cy + g.ry * 0.1, R);
  back.addColorStop(0, rgba(color, 0.18));
  back.addColorStop(0.6, rgba(color, 0.07));
  back.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = back;
  ctx.fillRect(g.cx - R, g.cy - R, R * 2, R * 2);
  // concave: a deep inner wall shadow under the upper-left rim (facing away from the key light)
  const sh = ctx.createLinearGradient(g.cx - g.rx, g.cy - g.ry, g.cx + g.rx * 0.45, g.cy + g.ry * 0.45);
  sh.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
  sh.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
  sh.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.lineJoin = 'round';
  trace(ctx, cav);
  ctx.strokeStyle = sh;
  ctx.lineWidth = w * 0.2;
  ctx.stroke();
  // soft cast shadow on the back wall below-right of the fruit (top-left key light)
  const fsh = ctx.createRadialGradient(g.cx + g.rx * 0.14, g.cy + g.ry * 0.18, 0, g.cx + g.rx * 0.14, g.cy + g.ry * 0.18, g.rx * 0.62);
  fsh.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  fsh.addColorStop(0.6, 'rgba(0, 0, 0, 0.2)');
  fsh.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = fsh;
  ctx.fillRect(g.cx - R, g.cy - R, R * 2, R * 2);

  // druse: a band hugging the wall, packed clusters of stubby crystals base to base, bare stone
  // between clusters; the inner ~75 % of the radius stays clear so the lit hollow shows
  const rng = mulberry32(seed + 2);
  const n = cav.length;
  const rc = (g.rx + g.ry) / 2; // mean cavity radius
  const list: Crystal[] = [];
  const wallAt = (th: number): Pt => {
    const fi = ((((th / (Math.PI * 2)) % 1) + 1) % 1) * n;
    const i0 = Math.floor(fi) % n, i1 = (i0 + 1) % n, f = fi - Math.floor(fi);
    return [cav[i0][0] + (cav[i1][0] - cav[i0][0]) * f, cav[i0][1] + (cav[i1][1] - cav[i0][1]) * f];
  };
  const start = rng() * Math.PI * 2;
  let th = start;
  let idx = 0;
  while (th < start + Math.PI * 2 - 0.15) {
    const count = 4 + Math.floor(rng() * 5);
    const bigA = Math.floor(rng() * count), bigB = rng() < 0.5 ? Math.floor(rng() * count) : -1;
    for (let m = 0; m < count && th < start + Math.PI * 2 - 0.1; m++) {
      const big = m === bigA || m === bigB;
      // ≤ 16 % of the radius; the one or two big ones of a cluster up to 20 %
      const len = rc * (big ? 0.13 + rng() * 0.07 : 0.06 + rng() * 0.08);
      const widthK = 0.55 + rng() * 0.2;
      const [px, py] = wallAt(th);
      const out = Math.atan2(py - g.cy, px - g.cx);
      const ul = -(Math.cos(out) + Math.sin(out)) * 0.7071;
      list.push({
        x: px + Math.cos(out) * 1.5,
        y: py + Math.sin(out) * 1.5,
        len,
        widthK,
        a: out + Math.PI + (rng() - 0.5) * 2 * 0.436, // ±25° off radial: packed, not rays
        // a key-light spark on at most 1 in 4 crystals, upper-left half of the ring only
        keyLit: idx % 4 === 0 && ul > 0.15 ? 0.6 + 0.2 * Math.min(1, ul) : 0,
      });
      idx++;
      th += (len * widthK * 0.85) / rc; // base to base, slight overlap
    }
    th += 0.08 + rng() * 0.17; // bare stone between clusters
  }
  // back (larger) crystals first, small ones overlap them in front
  list.sort((p, q) => q.len - p.len);
  const light = mixHex(color, KEY_LIGHT, 0.35);
  const dark = mixHex(color, STONE_BASE, 0.75);
  const lightBack = mixHex(light, STONE_BASE, 0.25);
  const darkBack = mixHex(dark, STONE_BASE, 0.25);
  const longest = list.length ? list[0].len : 1;
  ctx.globalAlpha = 0.9; // mid-tones: the fruit stays the brightest thing in the hollow
  for (const c of list) {
    const isBack = c.len > longest * 0.7;
    crystal(ctx, c, isBack ? lightBack : light, isBack ? darkBack : dark);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // the cut: dark broken rim, lower-right lip catching the key light
  trace(ctx, cav);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.stroke();
  const lip = ctx.createLinearGradient(g.cx - g.rx, g.cy - g.ry, g.cx + g.rx, g.cy + g.ry);
  lip.addColorStop(0, rgba(KEY_LIGHT, 0));
  lip.addColorStop(0.55, rgba(KEY_LIGHT, 0.04));
  lip.addColorStop(1, rgba(KEY_LIGHT, 0.3));
  ctx.save();
  ctx.translate(0.8, 1);
  trace(ctx, cav);
  ctx.strokeStyle = lip;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  return sprite.canvas;
}

/** Engraved text sized to fit `maxW`, never below `minPx`. */
function fitSize(ctx: CanvasRenderingContext2D, text: string, font: string, size: number, trackK: number, maxW: number, minPx: number): number {
  ctx.font = `600 ${size}px ${font}`;
  const tw = measureTracked(ctx, text, size * trackK);
  return Math.max(minPx, tw > maxW ? size * (maxW / tw) : size);
}

/** Bake the lower-lip labels (crop of the card from `lipTop` down). */
function bakeLabels(e: FruitEntity, w: number, dpr: number): HTMLCanvasElement {
  const g = geometry(w, w * 1.3);
  const L = g.lipBottom - g.lipTop;
  const [c, ctx] = canvasOf(w, g.h - g.lipTop, dpr);
  if (!ctx) return c;
  ctx.translate(0, -g.lipTop);
  const k = Math.max(0.7, Math.min(1, w / 272));
  const maxW = w - 24;
  const compact = !e.menuCardWidth;
  const color = e.menuRingColor ?? ICE;
  if (e.menuTitle) {
    const size = fitSize(ctx, e.menuTitle, FONT_SERIF, Math.max(16, (compact ? 15 : 22) * k), 0.16, maxW, MIN_INFO_PX);
    drawEngraved(ctx, e.menuTitle, g.cx, g.lipTop + L * (compact ? 0.48 : 0.24), { font: FONT_SERIF, size, tracking: size * 0.16, lit: true });
  }
  if (e.menuSubtitle && !compact) {
    // engraved, but the floor holds pale crystal light so it reads from the sofa
    const size = fitSize(ctx, e.menuSubtitle, FONT_UI, 15, 0.02, maxW, MIN_INFO_PX);
    drawEngraved(ctx, e.menuSubtitle, g.cx, g.lipTop + L * 0.51, {
      font: FONT_UI, size, tracking: size * 0.02, lit: false, floor: 'rgba(228, 216, 255, 0.72)', lipAlpha: 0.7,
    });
  }
  if (e.menuBadge && !compact) {
    // a small inlay of mode-coloured light
    const size = fitSize(ctx, e.menuBadge, FONT_UI, MIN_INFO_PX, 0.16, maxW, MIN_INFO_PX);
    drawEngraved(ctx, e.menuBadge, g.cx, g.lipTop + L * 0.78, {
      font: FONT_UI, size, tracking: size * 0.16, lit: false, floor: rgba(color, 0.78), lipAlpha: 0.3,
    });
  }
  return c;
}

interface Baked { canvas: HTMLCanvasElement; w: number }

/**
 * Baked half-geode bodies (per quantized width + colour + dpr) and lip labels (per text + width +
 * dpr + font epoch). While a resize drag is still changing the width, the previous sprite keeps
 * being served (and blitted at the exact size) until the new width has held for 150 ms.
 */
export class GeodeCardSprites {
  private bodies = new LruCache<string, Baked>(24);
  private labelCache = new LruCache<string, Baked>(24);
  private settle = new SettledKeys();
  private floats = new Map<number, FloatBody>();

  /** Body sprite for this card width (CSS px); `.w` is the width it was baked at. */
  body(widthPx: number, color: string, dpr: number, nowMs = performance.now()): Baked {
    const make = (key: string): Baked => {
      const [qw] = key.split('|');
      const w = Number(qw);
      return this.bodies.set(key, { canvas: bakeBody(w, color, dpr), w });
    };
    const want = `${quantizeWidth(widthPx)}|${color}|${dpr}`;
    const key = this.settle.pick(`b|${color}`, want, nowMs, this.bodies.has(want));
    return this.bodies.get(key) ?? make(key);
  }

  get(widthPx: number, color: string, dpr: number): HTMLCanvasElement {
    return this.body(widthPx, color, dpr).canvas;
  }

  labels(e: FruitEntity, widthPx: number, dpr: number, nowMs = performance.now()): Baked {
    const text = `${e.menuTitle}|${e.menuCardWidth ? `${e.menuSubtitle}|${e.menuBadge}` : '·'}|${e.menuRingColor ?? ''}`;
    const want = `${quantizeWidth(widthPx)}|${dpr}|${fontsEpoch()}|${text}`;
    const key = this.settle.pick(`l|${text}`, want, nowMs, this.labelCache.has(want));
    const hit = this.labelCache.get(key);
    if (hit) return hit;
    const w = Number(key.split('|')[0]);
    return this.labelCache.set(key, { canvas: bakeLabels(e, w, dpr), w });
  }

  /** Per-card float: HUD_FLOATS.card with phase + id·1.7. */
  float(id: number): FloatBody {
    let b = this.floats.get(id);
    if (!b) {
      const p: FloatParams = { ...HUD_FLOATS.card, phase: HUD_FLOATS.card.phase + id * 1.7 };
      b = new FloatBody(p);
      if (this.floats.size >= 64) this.floats.clear(); // stateless bodies (never kicked): a reset is invisible
      this.floats.set(id, b);
    }
    return b;
  }
}

/** Where a card (or the lab's compact geode) is drawn, before float and hover. */
export function geodeCardRect(e: FruitEntity, nowMs: number, viewportW: number, motion = 1): MenuCardRect | null {
  const r = menuCardRect(e, nowMs, viewportW, motion);
  if (r || !e.menuAction || e.menuCardWidth) return r;
  const w = e.radius * COMPACT_W;
  const h = w * 1.3;
  const k = Math.max(0, Math.min(1, (nowMs - e.spawnedAtMs) / (motion > 0 ? 300 : 180)));
  if (k <= 0.001) return null;
  const ax = e.anchorX ?? e.x, ay = e.anchorY ?? e.y;
  return { x: ax - w / 2, y: ay - h * CARD_FRUIT_FRAC, w, h, appear: k };
}

const cavityGlowCache = new Map<string, HTMLCanvasElement>();
function cavityGlowSprite(color: string): HTMLCanvasElement {
  const hit = cavityGlowCache.get(color);
  if (hit) return hit;
  // Unit space: x in [-rx*1.2, rx*1.2] = [-0.408, 0.408], y in [-ry*1.3, ry*1.3] = [-0.39, 0.39]
  const size = 160;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (g) {
    const sx = size / (0.34 * 2.4);
    const sy = size / (0.3 * 2.6);
    g.save();
    g.translate(size * 0.5, size * 0.5);
    g.scale(sx, sy);
    trace(g, cavityUnit(color), 1);
    g.clip();
    const gy = 0.3 * 0.15;
    const glow = g.createRadialGradient(0, gy, 0, 0, gy, 0.34 * 0.95);
    glow.addColorStop(0, rgba(color, 1));
    glow.addColorStop(0.5, rgba(color, 0.35));
    glow.addColorStop(1, rgba(color, 0));
    g.fillStyle = glow;
    g.fillRect(-0.45, -0.45, 0.9, 0.9);
    g.restore();
  }
  cavityGlowCache.set(color, c);
  return c;
}

/**
 * Card rock silhouette in unit card widths (w = 1, h = 1.3), centred on the cavity (0, 0) with +y down.
 * Slightly inset (0.985) so a depth occluder never pokes outside the 2D rock edge.
 */
const rockOutlineCache = new Map<string, Pt[]>();
export function cardRockOutline(color: string): Pt[] {
  const hit = rockOutlineCache.get(color);
  if (hit) return hit;
  const thick = 0.05;
  const h = 1.3;
  const g = geometry(1, h);
  const pts = roughOutline({
    cx: 0.5,
    cy: (h - thick) / 2 + 1 / 240,
    w: (1 - 4 / 240) / 1.05,
    h: (h - thick - 4 / 240) / 1.05,
    seed: hashStr(color) % 997,
    jag: 0.05,
    points: 40,
  });
  const out: Pt[] = pts.map(([px, py], i) => {
    const a = (i / pts.length) * Math.PI * 2;
    const extrude = Math.sin(a) > 0 ? thick * Math.sin(a) : 0;
    return [(px - g.cx) * 0.998, (py + extrude - g.cy) * 0.998];
  });
  rockOutlineCache.set(color, out);
  return out;
}

export function cardCavityOutline(color: string): Pt[] {
  return cavityUnit(color);
}

export { CARD_PARALLAX };

/** Paint a card with its cavity centre at the current origin. */
function paintCard(ctx: CanvasRenderingContext2D, sprites: GeodeCardSprites, e: FruitEntity, w: number, h: number, hover: number, dpr: number): void {
  const g = geometry(w, h);
  const color = e.menuRingColor ?? ICE;
  ctx.drawImage(sprites.body(w, color, dpr).canvas, -g.cx, -g.cy, w, h);
  const lab = sprites.labels(e, w, dpr);
  const lg = geometry(lab.w, lab.w * 1.3);
  const f = w / lab.w;
  ctx.drawImage(lab.canvas, -w / 2, (lg.lipTop - lg.cy) * f, w, (lg.h - lg.lipTop) * f);
  // the hollow glows in the mode colour from the back; it brightens under the pointer
  const a = GLOW_IDLE + (GLOW_HOVER - GLOW_IDLE) * hover;
  const prevComp = ctx.globalCompositeOperation;
  const prevAlpha = ctx.globalAlpha;
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = prevAlpha * a;
  ctx.drawImage(cavityGlowSprite(color), -g.rx * 1.2, -g.ry * 1.3, g.rx * 2.4, g.ry * 2.6);
  ctx.globalAlpha = prevAlpha;
  ctx.globalCompositeOperation = prevComp;
}

/** Draw one half-geode card on the background canvas (under the 3D fruit). */
export function drawGeodeCard(
  ctx: CanvasRenderingContext2D,
  entity: FruitEntity,
  nowMs: number,
  sprites: GeodeCardSprites,
  view: CardView = { parX: 0, parY: 0, motion: 1, viewportW: 1280 },
): void {
  const r = geodeCardRect(entity, nowMs, view.viewportW, view.motion);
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
