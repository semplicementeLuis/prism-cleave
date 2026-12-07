import { FILL_LIGHT, KEY_LIGHT, LIT_TEXT, STONE_BASE } from './palette.js';
import { mulberry32 } from './random.js';
import { roughOutline, type OutlineSpec, type Vec2 } from './rockShape.js';
import { rgba, shadeHex } from '../ui/gemMath.js';
import { polygon } from '../ui/gemCanvas.js';

/** A floating basalt fragment, in its own "rock units" (vw × vh). */
export interface RockSpec { vw: number; vh: number; outline: OutlineSpec; thickness: number; vein?: boolean; /** Top-face base colour (default STONE_BASE). */ base?: string }
export interface RockSprite { canvas: HTMLCanvasElement; vw: number; vh: number; scale: number }

export const FONT_SERIF = `'Cinzel', 'Trajan Pro', Georgia, serif`;
export const FONT_UI = `'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;

/** uiScale at 1280×800: the reference the HUD fractions (30% / 15% / 5.4%) are given at. */
const UI_AT_1280 = Math.min(1280 / 1440, 800 / 900) * 1.05;

/** HUD scale for a viewport (the `ui` cap): 0.78 … 1.2, from 1440×900. */
export function uiScale(width: number, height: number): number {
  return Math.max(0.78, Math.min(1.2, Math.min(width / 1440, height / 900) * 1.05));
}

/** Width in CSS px of a HUD fragment that is `fracAt1280` of a 1280 px viewport, scaled by uiScale. */
export function hudWidth(fracAt1280: number, ui: number, minPx = 0): number {
  return Math.max(minPx, (fracAt1280 * 1280 * ui) / UI_AT_1280);
}

export function deviceRatio(): number {
  return typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
}

/** Speckled basalt grain (light flecks + faint veins), tileable-ish, transparent background. */
export function basaltTexture(size: number, seed: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const rng = mulberry32(seed);
  const flecks = Math.round(2600 * (size / 256) ** 2);
  for (let i = 0; i < flecks; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const a = 0.015 + rng() * 0.06;
    g.fillStyle = rng() > 0.35 ? `rgba(190, 210, 255, ${a})` : `rgba(0, 0, 0, ${a * 4})`;
    g.fillRect(x, y, rng() > 0.9 ? 2 : 1, 1);
  }
  g.lineCap = 'round';
  for (let v = 0; v < 6; v++) {
    g.strokeStyle = `rgba(170, 200, 255, ${0.025 + rng() * 0.03})`;
    g.lineWidth = 0.5 + rng() * 0.9;
    g.beginPath();
    const y0 = rng() * size;
    g.moveTo(-10, y0);
    g.bezierCurveTo(size * 0.3, y0 + (rng() - 0.5) * 120, size * 0.7, y0 + (rng() - 0.5) * 120, size + 10, y0 + (rng() - 0.5) * 60);
    g.stroke();
  }
  return c;
}

let sharedTexture: HTMLCanvasElement | null = null;
function texture(): HTMLCanvasElement {
  if (!sharedTexture) sharedTexture = basaltTexture(256, 0x6eb5);
  return sharedTexture;
}

function path(ctx: CanvasRenderingContext2D, pts: Vec2[]): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

/**
 * Bake a rock body: extruded sides, underside fill-light stroke, textured top face, key-light rim.
 * `scale` = device px per rock unit. The returned canvas's 2D context is left with a rock-unit
 * transform so callers can bake more detail (sockets, carved bars) on top.
 */
export function renderRockSprite(spec: RockSpec, scale: number): RockSprite {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(spec.vw * scale));
  canvas.height = Math.max(1, Math.ceil(spec.vh * scale));
  const ctx = canvas.getContext('2d');
  const sprite = { canvas, vw: spec.vw, vh: spec.vh, scale };
  if (!ctx) return sprite;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const o = spec.outline;
  const top = roughOutline(o);
  const t = spec.thickness;
  const side: Vec2[] = top.map(([x, y]) => [x, y + t]);

  // 1. extruded side quads
  const sg = ctx.createLinearGradient(0, o.cy, 0, o.cy + o.h / 2 + t);
  sg.addColorStop(0, '#0c0a11');
  sg.addColorStop(0.6, '#191322');
  sg.addColorStop(1, '#3a2a80');
  ctx.fillStyle = sg;
  ctx.strokeStyle = sg;
  ctx.lineWidth = 0.6;
  ctx.lineJoin = 'round';
  for (let i = 0; i < top.length; i++) {
    const j = (i + 1) % top.length;
    path(ctx, [top[i], top[j], side[j], side[i]]);
    ctx.fill();
    ctx.stroke();
  }
  // 2. fill light catching the underside
  path(ctx, side);
  ctx.strokeStyle = 'rgba(150, 115, 255, 0.3)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 3. top face
  ctx.save();
  path(ctx, top);
  ctx.clip();
  ctx.fillStyle = spec.base ?? STONE_BASE;
  ctx.fillRect(0, 0, spec.vw, spec.vh);
  const pat = ctx.createPattern(texture(), 'repeat');
  if (pat) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); // grain stays device-pixel fine
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }
  // vignette from the top-left (radial on the bounding box, like SVG objectBoundingBox)
  ctx.save();
  ctx.scale(spec.vw, spec.vh);
  const vg = ctx.createRadialGradient(0.3, 0.15, 0, 0.3, 0.15, 1);
  vg.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vg.addColorStop(1, 'rgba(0, 0, 0, 0.62)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, 1, 1);
  ctx.restore();
  // fill light from the geode on the bottom 45%
  const fg = ctx.createLinearGradient(0, 0, 0, spec.vh);
  fg.addColorStop(0.55, rgba(FILL_LIGHT, 0));
  fg.addColorStop(1, rgba(FILL_LIGHT, 0.16));
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, spec.vw, spec.vh);
  if (spec.vein) {
    const { cx, cy } = o;
    ctx.beginPath();
    ctx.moveTo(cx - 160, cy + 26);
    ctx.quadraticCurveTo(cx - 95, cy + 10, cx - 60, cy + 32);
    ctx.quadraticCurveTo(cx - 25, cy + 54, cx + 45, cy + 34);
    ctx.quadraticCurveTo(cx + 115, cy + 14, cx + 160, cy + 20);
    ctx.strokeStyle = 'rgba(170, 135, 255, 0.28)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();

  // 4. key-light rim, bright top-left, fading out
  const kg = ctx.createLinearGradient(o.cx - o.w / 2, o.cy - o.h / 2, o.cx + o.w * 0.15, o.cy + o.h / 2);
  kg.addColorStop(0, rgba(KEY_LIGHT, 0.6));
  kg.addColorStop(0.45, rgba(KEY_LIGHT, 0.07));
  kg.addColorStop(1, rgba(KEY_LIGHT, 0));
  path(ctx, top);
  ctx.strokeStyle = kg;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  return sprite;
}

/** Draw a sprite centred at (0,0) of the current transform, `width` CSS px wide. */
export function drawSprite(ctx: CanvasRenderingContext2D, s: RockSprite, width: number): void {
  const h = (width * s.vh) / s.vw;
  ctx.drawImage(s.canvas, -width / 2, -h / 2, width, h);
}

/** Text with letter-spacing (canvas has no portable letterSpacing). Honours ctx.textAlign. */
export function fillTracked(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, tracking: number): number {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
  if (tracking <= 0.1) {
    ctx.fillText(text, x, y);
    return total;
  }
  const prevAlign = ctx.textAlign;
  let cursor = prevAlign === 'left' ? x : prevAlign === 'right' ? x - total : x - total * 0.5;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + tracking;
  }
  ctx.textAlign = prevAlign;
  return total;
}

/** Stroke text with letter-spacing (mirrors fillTracked). */
function strokeTracked(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, tracking: number): void {
  const chars = Array.from(text);
  if (tracking <= 0.1) {
    ctx.strokeText(text, x, y);
    return;
  }
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
  const prevAlign = ctx.textAlign;
  let cursor = prevAlign === 'left' ? x : prevAlign === 'right' ? x - total : x - total * 0.5;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.strokeText(chars[i], cursor, y);
    cursor += widths[i] + tracking;
  }
  ctx.textAlign = prevAlign;
}

export function measureTracked(ctx: CanvasRenderingContext2D, text: string, tracking: number): number {
  const chars = Array.from(text);
  return chars.reduce((s, ch) => s + ctx.measureText(ch).width, 0) + tracking * Math.max(0, chars.length - 1);
}

/**
 * Carved text, centred on x with an alphabetic baseline at y: lit lower-right lip, dark cavity,
 * and (when `lit`) a crystal-light fill. Units are those of the current transform.
 * `glow` (0..1) brightens the halo; `litAlpha` scales only the light fill. `floor` recolours the cut's
 * floor (default near-black) and `lipAlpha` sets the lit lower-right lip (default 0.5).
 */
export function drawEngraved(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  o: { font: string; size: number; tracking: number; lit: boolean; glow?: number; litAlpha?: number; floor?: string; lipAlpha?: number },
): void {
  ctx.save();
  ctx.font = `600 ${o.size}px ${o.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // upper-left wall of the cut, in shadow (the key light comes from the top-left)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  fillTracked(ctx, text, x - 0.5, y - 0.6, o.tracking);
  // lower-right lip catching the key light
  ctx.fillStyle = `rgba(224, 232, 255, ${o.lipAlpha ?? 0.5})`;
  fillTracked(ctx, text, x + 0.7, y + 0.9, o.tracking);
  ctx.fillStyle = o.floor ?? '#08070b';
  fillTracked(ctx, text, x, y, o.tracking);
  if (o.lit) {
    const glow = Math.max(0, o.glow ?? 0);
    const baseAlpha = ctx.globalAlpha * Math.max(0, Math.min(1, o.litAlpha ?? 1));
    // Soft halo via layered strokes (avoids browser shadowBlur vertical-offset bugs on fractional DPR)
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgb(170, 140, 255)';
    ctx.globalAlpha = baseAlpha * (0.14 + 0.14 * glow);
    ctx.lineWidth = (4.5 + 8 * glow) * Math.max(0.6, o.size / 40);
    strokeTracked(ctx, text, x, y, o.tracking);
    ctx.globalAlpha = baseAlpha * (0.28 + 0.2 * glow);
    ctx.lineWidth = (2 + 3.5 * glow) * Math.max(0.6, o.size / 40);
    strokeTracked(ctx, text, x, y, o.tracking);

    const g = ctx.createLinearGradient(0, y - o.size * 0.72, 0, y);
    g.addColorStop(0, LIT_TEXT[0]);
    g.addColorStop(0.5, LIT_TEXT[1]);
    g.addColorStop(1, LIT_TEXT[2]);
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = g;
    fillTracked(ctx, text, x, y, o.tracking);
    if (glow > 0.02) {
      ctx.globalAlpha = baseAlpha * glow * 0.45;
      ctx.fillStyle = '#ffffff';
      fillTracked(ctx, text, x, y, o.tracking);
    }
  }
  ctx.restore();
}

/** Inward crystal point of a druse lining (side view): base at (x, y), tip `h` along angle `ang` − 90°. */
export function crystalPoint(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ang: number, color: string): void {
  const c = Math.cos(ang), s = Math.sin(ang);
  const T = (px: number, py: number): [number, number] => [x + px * c - py * s, y + px * s + py * c];
  polygon(ctx, [T(-w / 2, 0), T(-w / 2, -h * 0.72), T(0, -h), T(0, 0)]);
  ctx.fillStyle = shadeHex(color, 0.33);
  ctx.fill();
  polygon(ctx, [T(0, 0), T(0, -h), T(w / 2, -h * 0.72), T(w / 2, 0)]);
  ctx.fillStyle = shadeHex(color, -0.17);
  ctx.fill();
  const [ax, ay] = T(0, 0), [bx, by] = T(0, -h);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 0.5;
  ctx.stroke();
}

let fontEpoch = 0;
let fontWatch = false;
/** Bumps whenever a web font finishes loading: include it in the key of any sprite with baked text. */
export function fontsEpoch(): number {
  if (!fontWatch && typeof document !== 'undefined' && document.fonts) {
    fontWatch = true;
    document.fonts.addEventListener('loadingdone', () => { fontEpoch++; });
    void document.fonts.ready.then(() => { fontEpoch++; });
  }
  return fontEpoch;
}
