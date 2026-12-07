import type { ControllerState } from '../../input/controllerPipeline.js';
import { buildGemGeometry, rgba, shadeHex } from '../../ui/gemMath.js';
import {
  menuCardMetrics,
  type CrystalShard,
  type FloatingText,
  type FruitEntity,
  type GameHudSnapshot,
  type JuiceParticle,
  type LabTarget,
  type ShatterRing,
  type SlashFlash,
  type TrailPoint,
  type WorldEvent,
} from './types.js';

export interface RenderScene {
  width: number;
  height: number;
  nowMs: number;
  hud: GameHudSnapshot;
  entities: FruitEntity[];
  shards: CrystalShard[];
  shatterRings: ShatterRing[];
  particles: JuiceParticle[];
  texts: FloatingText[];
  flashes: SlashFlash[];
  trail: TrailPoint[];
  labTargets: LabTarget[];
  controller: ControllerState;
  shakeX: number;
  shakeY: number;
  screenFlashAlpha: number;
  screenFlashColor: string;
  showLabOverlay: boolean;
  /** Gameplay events of this frame only. */
  events: WorldEvent[];
  /** In-play entities held frozen while paused (read-only). */
  frozenEntities: FruitEntity[];
}

const FONT_SERIF = `'Cinzel', 'Trajan Pro', Georgia, serif`;
const FONT_UI = `'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;

/** Life gems colour (ruby inlaid in obsidian) */
const LIFE_GEM = '#ff3d6e';
const ICE = '#8fe3ff';

/* ------------------------------------------------------------------ */
/* Deterministic pseudo random                                         */
/* ------------------------------------------------------------------ */

function hash(i: number, salt: number): number {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

interface Mote {
  x: number;
  y: number;
  speed: number;
  size: number;
  phase: number;
  alpha: number;
  sway: number;
  hue: number;
  glint: boolean;
}

const MOTE_HUES = ['#cfeeff', '#8fe3ff', '#b9c8ff', '#e6f6ff', '#c7b6ff'];

function buildMotes(count: number, salt: number, size: [number, number], alpha: [number, number], speed: [number, number]): Mote[] {
  return Array.from({ length: count }, (_, i) => ({
    x: hash(i, salt),
    y: hash(i, salt + 1.7),
    speed: speed[0] + hash(i, salt + 3.1) * (speed[1] - speed[0]),
    size: size[0] + hash(i, salt + 4.9) * (size[1] - size[0]),
    phase: hash(i, salt + 6.3) * Math.PI * 2,
    alpha: alpha[0] + hash(i, salt + 8.2) * (alpha[1] - alpha[0]),
    sway: 6 + hash(i, salt + 9.4) * 18,
    hue: Math.floor(hash(i, salt + 11.1) * MOTE_HUES.length),
    glint: hash(i, salt + 13.7) > 0.72,
  }));
}

const MOTES_FAR = buildMotes(70, 1, [0.6, 1.4], [0.18, 0.42], [0.003, 0.007]);
const MOTES_MID = buildMotes(34, 2, [1.6, 2.8], [0.22, 0.5], [0.006, 0.012]);
const MOTES_NEAR = buildMotes(12, 3, [3.0, 5.2], [0.25, 0.5], [0.011, 0.02]);

/* ------------------------------------------------------------------ */
/* Path helpers                                                        */
/* ------------------------------------------------------------------ */

function chamferPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cut: number): void {
  const c = Math.min(cut, w * 0.35, h * 0.35);
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

/** Elongated hexagonal plaque with pointed ends (like a cut baguette gem). */
function plaquePath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tip: number): void {
  ctx.beginPath();
  ctx.moveTo(x + tip, y);
  ctx.lineTo(x + w - tip, y);
  ctx.lineTo(x + w, y + h * 0.5);
  ctx.lineTo(x + w - tip, y + h);
  ctx.lineTo(x + tip, y + h);
  ctx.lineTo(x, y + h * 0.5);
  ctx.closePath();
}

function polygon(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
  ctx.closePath();
}

function octagon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, rot = 0): void {
  ctx.beginPath();
  const start = -Math.PI / 2 + Math.PI / 8 + rot;
  for (let i = 0; i < 8; i++) {
    const a = start + (i / 8) * Math.PI * 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

function drawTrackedText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, tracking: number): number {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
  if (tracking <= 0.1) {
    ctx.fillText(text, cx, cy);
    return total;
  }
  const prevAlign = ctx.textAlign;
  let cursor = ctx.textAlign === 'left' ? cx : ctx.textAlign === 'right' ? cx - total : cx - total * 0.5;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursor, cy);
    cursor += widths[i] + tracking;
  }
  ctx.textAlign = prevAlign;
  return total;
}

function measureTracked(ctx: CanvasRenderingContext2D, text: string, tracking: number): number {
  const chars = Array.from(text);
  return chars.reduce((s, ch) => s + ctx.measureText(ch).width, 0) + tracking * Math.max(0, chars.length - 1);
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp01(t);
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

/* ------------------------------------------------------------------ */
/* Gems & stone                                                        */
/* ------------------------------------------------------------------ */

/** Faceted brilliant-cut gem, same geometry as the DOM <Gem/>. */
function drawCutGem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  opts: { glow?: number; alpha?: number; sparkle?: number } = {},
): void {
  const geo = buildGemGeometry(cx, cy, r, 8, 0.5);
  ctx.save();
  ctx.globalAlpha *= opts.alpha ?? 1;

  if (opts.glow && opts.glow > 0) {
    ctx.shadowColor = rgba(color, 0.85);
    ctx.shadowBlur = opts.glow;
  }
  polygon(ctx, geo.outer);
  ctx.fillStyle = shadeHex(color, -0.35);
  ctx.fill();
  ctx.shadowBlur = 0;

  for (const f of geo.facets) {
    polygon(ctx, f.points);
    ctx.fillStyle = shadeHex(color, f.shade);
    ctx.fill();
  }

  const tg = ctx.createLinearGradient(cx - r * 0.4, cy - r * 0.5, cx + r * 0.4, cy + r * 0.5);
  tg.addColorStop(0, shadeHex(color, 0.62));
  tg.addColorStop(0.5, shadeHex(color, 0.12));
  tg.addColorStop(1, shadeHex(color, -0.28));
  polygon(ctx, geo.table);
  ctx.fillStyle = tg;
  ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.26)';
  ctx.lineWidth = Math.max(0.5, r * 0.022);
  ctx.lineJoin = 'round';
  for (const f of geo.facets) {
    polygon(ctx, f.points);
    ctx.stroke();
  }
  polygon(ctx, geo.outer);
  ctx.strokeStyle = shadeHex(color, 0.55);
  ctx.lineWidth = Math.max(0.8, r * 0.035);
  ctx.stroke();

  const sp = opts.sparkle ?? 0.85;
  if (sp > 0.02) {
    const sx = cx - r * 0.3;
    const sy = cy - r * 0.32;
    const s = r * 0.22 * (0.6 + sp * 0.6);
    ctx.globalAlpha *= Math.min(1, sp);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(sx, sy - s);
    ctx.lineTo(sx + s * 0.22, sy - s * 0.22);
    ctx.lineTo(sx + s, sy);
    ctx.lineTo(sx + s * 0.22, sy + s * 0.22);
    ctx.lineTo(sx, sy + s);
    ctx.lineTo(sx - s * 0.22, sy + s * 0.22);
    ctx.lineTo(sx - s, sy);
    ctx.lineTo(sx - s * 0.22, sy - s * 0.22);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Carved recess in the stone with a fine metal bezel, ready to hold a gem of radius r. */
function drawGemSocket(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, empty: boolean): void {
  ctx.save();
  // raised lip of stone around the recess
  octagon(ctx, cx, cy, r * 1.36);
  const lip = ctx.createLinearGradient(cx, cy - r * 1.36, cx, cy + r * 1.36);
  lip.addColorStop(0, 'rgba(210, 228, 255, 0.16)');
  lip.addColorStop(0.5, 'rgba(210, 228, 255, 0.03)');
  lip.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
  ctx.strokeStyle = lip;
  ctx.lineWidth = 1;
  ctx.stroke();

  // recess (darker on top = carved inward)
  octagon(ctx, cx, cy, r * 1.24);
  const rec = ctx.createLinearGradient(cx, cy - r * 1.24, cx, cy + r * 1.24);
  rec.addColorStop(0, '#020308');
  rec.addColorStop(0.55, '#0a0e18');
  rec.addColorStop(1, '#1a2132');
  ctx.fillStyle = rec;
  ctx.fill();
  const recEdge = ctx.createLinearGradient(cx, cy - r * 1.24, cx, cy + r * 1.24);
  recEdge.addColorStop(0, 'rgba(0,0,0,0.9)');
  recEdge.addColorStop(1, 'rgba(200,220,255,0.22)');
  ctx.strokeStyle = recEdge;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // metal bezel
  octagon(ctx, cx, cy, r * 1.07);
  const bez = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  bez.addColorStop(0, empty ? 'rgba(200,214,236,0.32)' : 'rgba(240,246,255,0.9)');
  bez.addColorStop(0.5, empty ? 'rgba(120,136,160,0.18)' : 'rgba(130,146,172,0.55)');
  bez.addColorStop(1, empty ? 'rgba(220,232,250,0.26)' : 'rgba(225,235,252,0.8)');
  ctx.strokeStyle = bez;
  ctx.lineWidth = Math.max(1, r * 0.075);
  ctx.stroke();

  if (empty) {
    // faint fracture lines where the gem used to sit
    ctx.strokeStyle = 'rgba(160, 180, 210, 0.16)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.55, cy - r * 0.35);
    ctx.lineTo(cx - r * 0.08, cy + r * 0.05);
    ctx.lineTo(cx + r * 0.18, cy - r * 0.42);
    ctx.moveTo(cx - r * 0.08, cy + r * 0.05);
    ctx.lineTo(cx + r * 0.42, cy + r * 0.5);
    ctx.moveTo(cx - r * 0.08, cy + r * 0.05);
    ctx.lineTo(cx - r * 0.3, cy + r * 0.6);
    ctx.stroke();
    ctx.fillStyle = rgba(LIFE_GEM, 0.18);
    drawDiamond(ctx, cx + r * 0.3, cy + r * 0.1, r * 0.08, r * 0.12);
    ctx.fill();
    drawDiamond(ctx, cx - r * 0.38, cy + r * 0.28, r * 0.06, r * 0.09);
    ctx.fill();
  }
  ctx.restore();
}

function makeStoneTexture(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  for (let i = 0; i < 2600; i++) {
    const x = hash(i, 21) * size;
    const y = hash(i, 22) * size;
    const a = 0.015 + hash(i, 23) * 0.06;
    g.fillStyle = hash(i, 24) > 0.35 ? `rgba(190, 210, 255, ${a})` : `rgba(0, 0, 0, ${a * 4})`;
    g.fillRect(x, y, hash(i, 25) > 0.9 ? 2 : 1, 1);
  }
  g.lineCap = 'round';
  for (let v = 0; v < 6; v++) {
    g.strokeStyle = `rgba(170, 200, 255, ${0.025 + hash(v, 31) * 0.03})`;
    g.lineWidth = 0.5 + hash(v, 32) * 0.9;
    g.beginPath();
    const y0 = hash(v, 33) * size;
    g.moveTo(-10, y0);
    g.bezierCurveTo(size * 0.3, y0 + (hash(v, 34) - 0.5) * 120, size * 0.7, y0 + (hash(v, 35) - 0.5) * 120, size + 10, y0 + (hash(v, 36) - 0.5) * 60);
    g.stroke();
  }
  return c;
}

/* ------------------------------------------------------------------ */
/* Renderer                                                            */
/* ------------------------------------------------------------------ */

export class FruitNinjaRenderer {
  private bgCache = new Map<string, HTMLCanvasElement>();
  private stoneTex: HTMLCanvasElement | null = null;
  private patternCache = new WeakMap<CanvasRenderingContext2D, CanvasPattern | null>();
  private glowSprites = new Map<string, HTMLCanvasElement>();
  private titleCache: { key: string; canvas: HTMLCanvasElement; w: number; h: number } | null = null;

  // HUD animation memory
  private livesPrev = -1;
  private lifeLostAt: number[] = [];
  private lifeSetAt: number[] = [];
  private scorePrev = 0;
  private scorePopAt = -9999;
  private lastPhase = '';

  /* ---------------- shared stone surface ---------------- */

  private stonePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (this.patternCache.has(ctx)) return this.patternCache.get(ctx) ?? null;
    if (!this.stoneTex) this.stoneTex = makeStoneTexture();
    const p = ctx.createPattern(this.stoneTex, 'repeat');
    this.patternCache.set(ctx, p);
    return p;
  }

  /** Fill the current path as a slab of polished obsidian. Path must already be set. */
  private fillStone(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    opts: { alpha?: number; shadow?: boolean } = {},
  ): void {
    const a = opts.alpha ?? 1;
    ctx.save();
    if (opts.shadow !== false) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 12;
    }
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, `rgba(25, 32, 50, ${0.94 * a})`);
    g.addColorStop(0.5, `rgba(14, 19, 31, ${0.95 * a})`);
    g.addColorStop(1, `rgba(8, 11, 19, ${0.97 * a})`);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    const pat = this.stonePattern(ctx);
    if (pat) {
      ctx.save();
      ctx.clip();
      ctx.globalAlpha *= 0.9 * a;
      ctx.fillStyle = pat;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    }
  }

  private glowSprite(color: string): HTMLCanvasElement {
    const cached = this.glowSprites.get(color);
    if (cached) return cached;
    const s = 64;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const g = c.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grad.addColorStop(0, rgba(color, 0.9));
      grad.addColorStop(0.25, rgba(color, 0.32));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, s, s);
    }
    this.glowSprites.set(color, c);
    return c;
  }

  /* ---------------- background: the luminous void ---------------- */

  private ensureBackground(width: number, height: number): HTMLCanvasElement {
    const key = `${width}x${height}`;
    const existing = this.bgCache.get(key);
    if (existing) return existing;
    if (this.bgCache.size > 4) this.bgCache.clear();

    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(width));
    c.height = Math.max(1, Math.floor(height));
    const g = c.getContext('2d');
    if (g) {
      const maxDim = Math.max(width, height);
      const base = g.createRadialGradient(width * 0.5, height * 0.42, 0, width * 0.5, height * 0.5, maxDim * 0.78);
      base.addColorStop(0, '#0c1528');
      base.addColorStop(0.38, '#070c18');
      base.addColorStop(0.75, '#04060d');
      base.addColorStop(1, '#020307');
      g.fillStyle = base;
      g.fillRect(0, 0, width, height);

      const vig = g.createRadialGradient(width * 0.5, height * 0.5, maxDim * 0.3, width * 0.5, height * 0.5, maxDim * 0.8);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = vig;
      g.fillRect(0, 0, width, height);
    }
    this.bgCache.set(key, c);
    return c;
  }

  private drawNebula(ctx: CanvasRenderingContext2D, width: number, height: number, t: number, strength: number): void {
    const maxDim = Math.max(width, height);
    const blobs: Array<{ rgb: string; a: number; x: number; y: number; r: number }> = [
      { rgb: '70, 120, 255', a: 0.085, x: 0.28 + Math.sin(t * 0.05) * 0.06, y: 0.34 + Math.cos(t * 0.041) * 0.05, r: 0.55 },
      { rgb: '150, 100, 255', a: 0.055, x: 0.74 + Math.cos(t * 0.037) * 0.06, y: 0.58 + Math.sin(t * 0.046) * 0.05, r: 0.5 },
      { rgb: '40, 205, 230', a: 0.05, x: 0.5 + Math.sin(t * 0.03) * 0.1, y: 1.02, r: 0.5 },
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of blobs) {
      const gx = b.x * width;
      const gy = b.y * height;
      const gr = b.r * maxDim;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      grad.addColorStop(0, `rgba(${b.rgb}, ${b.a * strength})`);
      grad.addColorStop(0.5, `rgba(${b.rgb}, ${b.a * 0.35 * strength})`);
      grad.addColorStop(1, `rgba(${b.rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }

  private drawLightShafts(ctx: CanvasRenderingContext2D, width: number, height: number, t: number, strength: number): void {
    if (strength <= 0.01) return;
    const ox = width * 0.5;
    const oy = -height * 0.22;
    const shafts = [
      { a: -0.34, w: 0.05, alpha: 0.04, f: 0.11 },
      { a: -0.12, w: 0.035, alpha: 0.05, f: 0.07 },
      { a: 0.05, w: 0.06, alpha: 0.035, f: 0.09 },
      { a: 0.24, w: 0.03, alpha: 0.045, f: 0.13 },
      { a: 0.4, w: 0.045, alpha: 0.03, f: 0.06 },
    ];
    const len = height * 1.25;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of shafts) {
      const ang = Math.PI / 2 + s.a + Math.sin(t * s.f + s.a * 10) * 0.035;
      const breathe = 0.6 + 0.4 * Math.sin(t * s.f * 2.3 + s.a * 7);
      const a0 = ang - s.w * 0.5;
      const a1 = ang + s.w * 0.5;
      const grad = ctx.createLinearGradient(ox, oy, ox + Math.cos(ang) * len, oy + Math.sin(ang) * len);
      grad.addColorStop(0, `rgba(160, 215, 255, ${s.alpha * breathe * strength})`);
      grad.addColorStop(0.55, `rgba(140, 190, 255, ${s.alpha * 0.4 * breathe * strength})`);
      grad.addColorStop(1, 'rgba(140, 190, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + Math.cos(a0) * len, oy + Math.sin(a0) * len);
      ctx.lineTo(ox + Math.cos(a1) * len, oy + Math.sin(a1) * len);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMoteLayer(
    ctx: CanvasRenderingContext2D,
    motes: Mote[],
    depth: 0 | 1 | 2,
    width: number,
    height: number,
    t: number,
    parX: number,
    parY: number,
    strength: number,
  ): void {
    const par = [6, 16, 34][depth];
    ctx.save();
    for (const m of motes) {
      const yp = (m.y - t * m.speed) % 1;
      const y = (yp < 0 ? yp + 1 : yp) * (height + 40) - 20 - parY * par;
      const x = m.x * width + Math.sin(t * 0.32 + m.phase) * m.sway - parX * par;
      const tw = 0.5 + 0.5 * Math.sin(t * (0.9 + depth * 0.35) + m.phase * 3.1);
      const edge = Math.min(1, (y + 20) / (height * 0.18), (height + 20 - y) / (height * 0.12));
      const a = m.alpha * (0.45 + 0.55 * tw) * Math.max(0, edge) * strength;
      if (a <= 0.01) continue;
      const hue = MOTE_HUES[m.hue];
      ctx.globalAlpha = a;
      if (depth === 0) {
        ctx.fillStyle = hue;
        ctx.fillRect(x, y, m.size, m.size);
        continue;
      }
      if (depth === 2) {
        const gs = m.size * 7;
        ctx.globalAlpha = a * 0.5;
        ctx.drawImage(this.glowSprite(hue), x - gs / 2, y - gs / 2, gs, gs);
        ctx.globalAlpha = a;
      }
      ctx.fillStyle = hue;
      drawDiamond(ctx, x, y, m.size * 0.62, m.size);
      ctx.fill();

      if (m.glint && tw > 0.93) {
        const k = (tw - 0.93) / 0.07;
        const fl = m.size * (4 + depth * 3) * k;
        ctx.globalAlpha = a * k;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(x - fl, y);
        ctx.lineTo(x + fl, y);
        ctx.moveTo(x, y - fl);
        ctx.lineTo(x, y + fl);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Layer 1 (BEHIND Three.js 3D WebGL canvas): the luminous void + carved cards */
  renderBackground(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, nowMs, hud } = scene;
    const t = nowMs * 0.001;

    ctx.save();
    ctx.translate(scene.shakeX, scene.shakeY);

    ctx.drawImage(this.ensureBackground(width, height), 0, 0, width, height);

    const calm = hud.phase === 'menu' || hud.phase === 'gameover' || hud.phase === 'paused';
    const playing = hud.phase === 'playing';
    this.drawNebula(ctx, width, height, t, playing ? 0.7 : 1);
    this.drawLightShafts(ctx, width, height, t, calm ? 1 : 0.25);

    const ctrl = scene.controller;
    const hasPtr = ctrl.connected || ctrl.source === 'mouse';
    const parX = hasPtr ? ctrl.x - 0.5 : 0;
    const parY = hasPtr ? ctrl.y - 0.5 : 0;
    const moteStrength = playing ? 0.55 : 1;
    this.drawMoteLayer(ctx, MOTES_FAR, 0, width, height, t, parX, parY, moteStrength);
    this.drawMoteLayer(ctx, MOTES_MID, 1, width, height, t, parX, parY, moteStrength);
    this.drawMoteLayer(ctx, MOTES_NEAR, 2, width, height, t, parX, parY, moteStrength * (playing ? 0.6 : 1));

    if (hud.phase === 'paused' || hud.phase === 'gameover') {
      ctx.fillStyle = hud.phase === 'paused' ? 'rgba(2, 4, 10, 0.5)' : 'rgba(2, 4, 10, 0.28)';
      ctx.fillRect(-30, -30, width + 60, height + 60);
    }

    for (const entity of scene.entities) {
      if (!entity.menuAction) continue;
      if (entity.menuCardWidth) this.drawMenuCard(ctx, entity, nowMs, width);
      else this.drawCompactOrb(ctx, entity, nowMs);
    }

    if (hud.phase === 'lab') {
      this.drawLabGrid(ctx, width, height);
      for (const target of scene.labTargets) this.drawLabTarget(ctx, target, nowMs);
    }

    ctx.restore();
  }

  /** Layer 3 (IN FRONT OF Three.js 3D WebGL canvas): VFX, blade trail, HUD */
  renderOverlay(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, nowMs } = scene;
    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.translate(scene.shakeX, scene.shakeY);

    for (const ring of scene.shatterRings) {
      const ratio = Math.max(0, ring.life / ring.maxLife);
      ctx.save();
      ctx.translate(ring.x, ring.y);
      ctx.rotate(ring.angle);
      ctx.globalAlpha = ratio * 0.8;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 1.5 + ratio * 4;
      ctx.shadowColor = ring.color;
      ctx.shadowBlur = 16;
      octagon(ctx, 0, 0, ring.radius);
      ctx.stroke();
      ctx.globalAlpha = ratio * 0.55;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      octagon(ctx, 0, 0, ring.radius * 0.7, Math.PI / 8);
      ctx.stroke();
      ctx.restore();
    }

    for (const p of scene.particles) {
      const ratio = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = Math.min(1, ratio * 1.25);
      if (p.particleKind === 'spark') {
        const r = p.radius * (0.45 + 0.75 * ratio);
        ctx.translate(p.x, p.y);
        ctx.rotate(nowMs * 0.008 + p.x * 0.02);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const rad = i % 2 === 0 ? r * 1.7 : r * 0.38;
          const a = (i / 8) * Math.PI * 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        const r = p.radius * (0.4 + 0.6 * ratio);
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.atan2(p.vy, p.vx));
        ctx.fillStyle = p.color;
        drawDiamond(ctx, 0, 0, r * 1.35, r * 0.75);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const f of scene.flashes) {
      const ratio = Math.max(0, f.life / f.maxLife);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = ratio * 0.6;
      ctx.strokeStyle = '#c4b5fd';
      ctx.lineWidth = 4 + ratio * 7;
      ctx.beginPath();
      ctx.moveTo(f.ax - 2, f.ay + 2);
      ctx.lineTo(f.bx - 2, f.by + 2);
      ctx.stroke();
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 3 + ratio * 6;
      ctx.shadowColor = f.color;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.moveTo(f.ax, f.ay);
      ctx.lineTo(f.bx, f.by);
      ctx.stroke();
      ctx.globalAlpha = ratio;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6 + ratio * 2.5;
      ctx.beginPath();
      ctx.moveTo(f.ax, f.ay);
      ctx.lineTo(f.bx, f.by);
      ctx.stroke();
      ctx.restore();
    }

    for (const ft of scene.texts) {
      const ratio = Math.max(0, ft.life / ft.maxLife);
      const scale = ratio > 0.8 ? 1 + (1 - ratio) * 1.4 : 1;
      ctx.save();
      ctx.globalAlpha = Math.min(1, ratio * 1.6);
      ctx.translate(ft.x, ft.y);
      ctx.scale(scale, scale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${ft.size}px ${FONT_SERIF}`;
      ctx.lineWidth = Math.max(3, ft.size * 0.14);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(3, 5, 12, 0.85)';
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = ft.color;
      ctx.shadowColor = rgba(ft.color.startsWith('#') ? ft.color : ICE, 0.5);
      ctx.shadowBlur = 14;
      ctx.fillText(ft.text, 0, 0);
      if (ft.subtext) {
        ctx.shadowBlur = 0;
        ctx.font = `700 ${Math.round(ft.size * 0.36)}px ${FONT_UI}`;
        const sy = ft.size * 0.86;
        ctx.strokeText(ft.subtext, 0, sy);
        ctx.fillStyle = '#e6f2ff';
        drawTrackedText(ctx, ft.subtext, 0, sy, ft.size * 0.06);
      }
      ctx.restore();
    }

    if (scene.screenFlashAlpha > 0.005) {
      ctx.save();
      ctx.globalAlpha = scene.screenFlashAlpha;
      ctx.fillStyle = scene.screenFlashColor;
      ctx.fillRect(-30, -30, width + 60, height + 60);
      ctx.restore();
    }

    ctx.restore();

    this.drawBladeTrail(ctx, scene.trail, nowMs);
    this.drawCanvasHud(ctx, scene);
    this.drawPointerReticle(ctx, scene.controller, width, height, scene.showLabOverlay || scene.hud.phase === 'lab');
  }

  /* ---------------- carved mode / action cards ---------------- */

  private drawMenuCard(ctx: CanvasRenderingContext2D, entity: FruitEntity, nowMs: number, viewportW: number): void {
    const color = entity.menuRingColor ?? ICE;
    const hover = entity.hoverAmount ?? 0;
    const ax = entity.anchorX ?? entity.x;
    const ay = entity.anchorY ?? entity.y;
    const r = entity.radius;
    const { cardW: w, cardH: h, fruitOffset } = menuCardMetrics(entity.menuCardWidth ?? r * 4.5, r);

    const delay = (ax / Math.max(1, viewportW)) * 160;
    const appear = easeOutCubic((nowMs - entity.spawnedAtMs - delay) / 560);
    if (appear <= 0.001) return;

    const x = ax - w * 0.5;
    const y = ay - fruitOffset + (1 - appear) * 16;
    const cut = Math.min(18, w * 0.075);

    ctx.save();
    ctx.globalAlpha = appear;

    // 1. Soft coloured aura spilling onto the void
    const aura = ctx.createRadialGradient(ax, ay, r * 0.4, ax, ay, w * 0.95);
    aura.addColorStop(0, rgba(color, 0.1 + hover * 0.16));
    aura.addColorStop(0.6, rgba(color, 0.025 + hover * 0.04));
    aura.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = aura;
    ctx.fillRect(ax - w, ay - w, w * 2, w * 2);

    // 2. Obsidian slab
    chamferPath(ctx, x, y, w, h, cut);
    this.fillStone(ctx, x, y, w, h);

    ctx.save();
    chamferPath(ctx, x, y, w, h, cut);
    ctx.clip();
    const wash = ctx.createRadialGradient(ax, y + fruitOffset, 0, ax, y + fruitOffset, w * 0.8);
    wash.addColorStop(0, rgba(color, 0.13 + hover * 0.14));
    wash.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = wash;
    ctx.fillRect(x, y, w, h);

    // polished diagonal reflection, sweeps across on hover
    const sweep = hover > 0.02 ? ((nowMs * 0.00045) % 1.8) - 0.4 : 0.15;
    const sx = x + sweep * w;
    const sheen = ctx.createLinearGradient(sx - w * 0.5, y, sx + w * 0.2, y + h * 0.6);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, `rgba(255,255,255,${0.035 + hover * 0.05})`);
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, w, h);
    ctx.restore();

    // bevel: bright top edge, dark lower edge
    chamferPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, cut);
    const border = ctx.createLinearGradient(x, y, x, y + h);
    border.addColorStop(0, rgba(color, 0.4 + hover * 0.5));
    border.addColorStop(0.3, `rgba(220, 235, 255, ${0.1 + hover * 0.14})`);
    border.addColorStop(1, `rgba(220, 235, 255, ${0.05 + hover * 0.12})`);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1 + hover * 0.4;
    ctx.stroke();

    // engraved inner groove (dark + light line)
    const inset = 7;
    chamferPath(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, cut * 0.7);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    chamferPath(ctx, x + inset + 0.5, y + inset + 1, w - inset * 2 - 1, h - inset * 2 - 1, cut * 0.7);
    ctx.strokeStyle = `rgba(210, 228, 255, ${0.045 + hover * 0.05})`;
    ctx.stroke();

    // 3. Keystone gem set into the top edge
    const kr = Math.max(6, Math.min(9, w * 0.034));
    drawGemSocket(ctx, ax, y + inset + kr * 1.9, kr, false);
    drawCutGem(ctx, ax, y + inset + kr * 1.9, kr, color, {
      glow: 6 + hover * 16,
      sparkle: 0.4 + hover * 0.6 * (0.6 + 0.4 * Math.sin(nowMs * 0.006)),
    });

    // 4. Pedestal light pool + engraved disc under the floating fruit
    const fy = y + fruitOffset;
    const poolY = fy + r * 1.22;
    ctx.save();
    ctx.translate(ax, poolY);
    ctx.scale(1, 0.24);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.15);
    pool.addColorStop(0, rgba(color, 0.42 + hover * 0.25));
    pool.addColorStop(0.5, rgba(color, 0.1 + hover * 0.08));
    pool.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(color, 0.22 + hover * 0.3);
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // thin rotating facet halo
    ctx.save();
    ctx.translate(ax, entity.y);
    const haloR = r * (1.42 + hover * 0.05);
    ctx.rotate(nowMs * (0.00018 + hover * 0.00025) + entity.id);
    octagon(ctx, 0, 0, haloR);
    ctx.strokeStyle = rgba(color, 0.14 + hover * 0.36);
    ctx.lineWidth = 0.9;
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 - Math.PI / 2 + Math.PI / 8;
      ctx.fillStyle = i === 0 ? '#ffffff' : rgba(color, 0.5 + hover * 0.5);
      drawDiamond(ctx, Math.cos(a) * haloR, Math.sin(a) * haloR, 1.8 + hover, 2.6 + hover);
      ctx.fill();
    }
    ctx.restore();

    // 5. Inscription
    const textTop = y + h * 0.66;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (entity.menuTitle) {
      const px = Math.round(Math.max(15, Math.min(22, w * 0.082)));
      ctx.font = `700 ${px}px ${FONT_SERIF}`;
      ctx.fillStyle = '#f2f6ff';
      if (hover > 0.05) {
        ctx.shadowColor = rgba(color, 0.55 * hover);
        ctx.shadowBlur = 14;
      }
      drawTrackedText(ctx, entity.menuTitle, ax, textTop + 6, px * 0.16);
      ctx.shadowBlur = 0;
    }
    if (entity.menuSubtitle) {
      ctx.font = `500 ${w < 210 ? 11.5 : 12.5}px ${FONT_UI}`;
      ctx.fillStyle = `rgba(196, 210, 235, ${0.6 + hover * 0.25})`;
      ctx.fillText(entity.menuSubtitle, ax, textTop + 30, w - 30);
    }

    // badge ⇄ "TAGLIA" cue cross-fade
    const by = y + h - inset - 17;
    const drawCaption = (text: string, col: string, alpha: number) => {
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.font = `700 10px ${FONT_UI}`;
      const tw = measureTracked(ctx, text, 2.4);
      ctx.fillStyle = col;
      drawTrackedText(ctx, text, ax, by, 2.4);
      const gap = 10;
      const lineL = Math.min(26, (w - tw) * 0.5 - 24);
      if (lineL > 4) {
        for (const dir of [-1, 1]) {
          const x0 = ax + dir * (tw * 0.5 + gap);
          const lg = ctx.createLinearGradient(x0, by, x0 + dir * lineL, by);
          lg.addColorStop(0, rgba(color, 0.55));
          lg.addColorStop(1, rgba(color, 0));
          ctx.strokeStyle = lg;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0 + dir * 5, by);
          ctx.lineTo(x0 + dir * lineL, by);
          ctx.stroke();
          ctx.fillStyle = rgba(color, 0.85);
          drawDiamond(ctx, x0, by, 2.2, 2.2);
          ctx.fill();
        }
      }
      ctx.restore();
    };
    if (entity.menuBadge) drawCaption(entity.menuBadge, rgba(color, 0.92), 1 - clamp01(hover * 1.6));
    drawCaption('TAGLIA IL CRISTALLO', '#ffffff', clamp01((hover - 0.35) * 1.8));

    ctx.restore();
  }

  private drawCompactOrb(ctx: CanvasRenderingContext2D, entity: FruitEntity, nowMs: number): void {
    const color = entity.menuRingColor ?? ICE;
    const hover = entity.hoverAmount ?? 0;
    const ringR = entity.radius * 1.55;
    ctx.save();
    ctx.translate(entity.x, entity.y);
    const glow = ctx.createRadialGradient(0, 0, entity.radius * 0.4, 0, 0, ringR * 1.5);
    glow.addColorStop(0, rgba(color, 0.2 + hover * 0.16));
    glow.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, ringR * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(nowMs * 0.0004);
    octagon(ctx, 0, 0, ringR);
    ctx.strokeStyle = rgba(color, 0.5 + hover * 0.4);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
    if (entity.menuTitle) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 13px ${FONT_SERIF}`;
      ctx.fillStyle = '#f2f6ff';
      drawTrackedText(ctx, entity.menuTitle, entity.anchorX ?? entity.x, (entity.anchorY ?? entity.y) + ringR + 22, 3);
      ctx.restore();
    }
  }

  /* ---------------- blade + reticle ---------------- */

  private drawBladeTrail(ctx: CanvasRenderingContext2D, trail: TrailPoint[], nowMs: number): void {
    if (trail.length < 2) return;
    let runStart = -1;
    const renderRun = (startIdx: number, endIdx: number) => {
      const len = endIdx - startIdx + 1;
      if (len < 2) return;
      for (let i = startIdx + 1; i <= endIdx; i++) {
        const prev = trail[i - 1];
        const curr = trail[i];
        const life = Math.max(0, 1 - (nowMs - curr.timeMs) / 165);
        if (life <= 0) continue;
        const t = (i - startIdx) / (len - 1);
        const width = (2.6 + Math.min(13, curr.speed * 1.9)) * life * (0.32 + 0.68 * t);
        const sx = i === startIdx + 1 ? prev.x : (prev.x + curr.x) * 0.5;
        const sy = i === startIdx + 1 ? prev.y : (prev.y + curr.y) * 0.5;
        const next = i < endIdx ? trail[i + 1] : null;
        const ex = next ? (curr.x + next.x) * 0.5 : curr.x;
        const ey = next ? (curr.y + next.y) * 0.5 : curr.y;

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalAlpha = life * 0.36;
        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = width * 2.3;
        ctx.shadowColor = '#8b5cf6';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.moveTo(sx - 1.5, sy + 1.5);
        if (next) ctx.quadraticCurveTo(curr.x - 1.5, curr.y + 1.5, ex - 1.5, ey + 1.5);
        else ctx.lineTo(ex - 1.5, ey + 1.5);
        ctx.stroke();

        ctx.globalAlpha = life * 0.62;
        ctx.strokeStyle = '#67d8ff';
        ctx.lineWidth = width * 1.55;
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        if (next) ctx.quadraticCurveTo(curr.x, curr.y, ex, ey);
        else ctx.lineTo(ex, ey);
        ctx.stroke();

        ctx.globalAlpha = life * 0.96;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.2, width * 0.62);
        ctx.shadowBlur = 4;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        if (next) ctx.quadraticCurveTo(curr.x, curr.y, ex, ey);
        else ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.restore();
      }
    };
    for (let i = 0; i < trail.length; i++) {
      if (trail[i].slashing) {
        if (runStart === -1) runStart = i;
      } else if (runStart !== -1) {
        renderRun(runStart, i - 1);
        runStart = -1;
      }
    }
    if (runStart !== -1) renderRun(runStart, trail.length - 1);
  }

  private drawPointerReticle(
    ctx: CanvasRenderingContext2D,
    ctrl: ControllerState,
    width: number,
    height: number,
    showRawGhost: boolean,
  ): void {
    if (!ctrl.connected && ctrl.source !== 'mouse') return;
    const x = ctrl.x * width;
    const y = ctrl.y * height;

    if (showRawGhost) {
      ctx.save();
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.7)';
      ctx.lineWidth = 1.4;
      drawDiamond(ctx, ctrl.rawX * width, ctrl.rawY * height, 7, 7);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    if (ctrl.isSlashing) {
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#67d8ff';
      ctx.shadowBlur = 16;
      drawDiamond(ctx, 0, 0, 6.5, 6.5);
      ctx.fill();
    } else {
      const armed = ctrl.holdMode && !ctrl.touchDown;
      const col = armed ? 'rgba(255, 201, 92, 0.85)' : 'rgba(170, 228, 255, 0.85)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.shadowColor = 'rgba(80, 190, 255, 0.45)';
      ctx.shadowBlur = 8;
      // four facet ticks
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(0, -14);
        ctx.lineTo(4, -10);
        ctx.moveTo(0, -14);
        ctx.lineTo(-4, -10);
        ctx.stroke();
        ctx.restore();
      }
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      drawDiamond(ctx, 0, 0, 2.6, 2.6);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---------------- lab ---------------- */

  private drawLabGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(143, 227, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(width * 0.5, 0);
    ctx.lineTo(width * 0.5, height);
    ctx.moveTo(0, height * 0.5);
    ctx.lineTo(width, height * 0.5);
    ctx.stroke();
    for (const frac of [0.12, 0.25, 0.38]) {
      octagon(ctx, width * 0.5, height * 0.5, Math.min(width, height) * frac);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawLabTarget(ctx: CanvasRenderingContext2D, target: LabTarget, nowMs: number): void {
    const pulse = 1 + 0.05 * Math.sin(nowMs * 0.008);
    ctx.save();
    ctx.translate(target.x, target.y);
    ctx.rotate(nowMs * 0.0005);
    octagon(ctx, 0, 0, target.radius * pulse);
    ctx.strokeStyle = ICE;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(143, 227, 255, 0.5)';
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.restore();
    drawCutGem(ctx, target.x, target.y, target.radius * 0.38, ICE, { glow: 12 });
  }

  /* ---------------- HUD ---------------- */

  private uiScale(width: number, height: number): number {
    return Math.max(0.78, Math.min(1.2, Math.min(width / 1440, height / 900) * 1.05));
  }

  private trackHudState(hud: GameHudSnapshot, nowMs: number): void {
    if (hud.phase !== this.lastPhase) {
      if (hud.phase === 'playing' && this.lastPhase !== 'paused') {
        // fresh run: set every gem with a staggered pop
        this.livesPrev = -1;
        this.scorePrev = hud.score;
      }
      this.lastPhase = hud.phase;
    }
    if (this.livesPrev < 0) {
      this.lifeSetAt = Array.from({ length: hud.maxLives }, (_, i) => nowMs + 160 + i * 110);
      this.lifeLostAt = Array.from({ length: hud.maxLives }, () => -1);
      this.livesPrev = hud.lives;
    } else if (hud.lives < this.livesPrev) {
      for (let i = hud.lives; i < this.livesPrev; i++) this.lifeLostAt[i] = nowMs;
      this.livesPrev = hud.lives;
    } else if (hud.lives > this.livesPrev) {
      for (let i = this.livesPrev; i < hud.lives; i++) {
        this.lifeSetAt[i] = nowMs + (i - this.livesPrev) * 110;
        this.lifeLostAt[i] = -1;
      }
      this.livesPrev = hud.lives;
    }
    if (hud.score !== this.scorePrev) {
      if (hud.score > this.scorePrev) this.scorePopAt = nowMs;
      this.scorePrev = hud.score;
    }
  }

  private drawPlaque(
    ctx: CanvasRenderingContext2D,
    cx: number,
    y: number,
    w: number,
    h: number,
    s: number,
    accent: string,
  ): void {
    const x = cx - w * 0.5;
    const tip = h * 0.5;

    // fine wings extending from the pointed ends
    const wing = 70 * s;
    for (const dir of [-1, 1]) {
      const x0 = cx + dir * w * 0.5;
      const yy = y + h * 0.5;
      const g = ctx.createLinearGradient(x0, yy, x0 + dir * wing, yy);
      g.addColorStop(0, 'rgba(200, 225, 255, 0.32)');
      g.addColorStop(1, 'rgba(200, 225, 255, 0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0 + dir * 6 * s, yy);
      ctx.lineTo(x0 + dir * wing, yy);
      ctx.stroke();
      ctx.fillStyle = 'rgba(200, 225, 255, 0.45)';
      drawDiamond(ctx, x0 + dir * (wing * 0.45), yy, 1.8 * s, 1.8 * s);
      ctx.fill();
    }

    plaquePath(ctx, x, y, w, h, tip);
    this.fillStone(ctx, x, y, w, h);

    // top bevel highlight + border
    plaquePath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, tip - 0.5);
    const border = ctx.createLinearGradient(x, y, x, y + h);
    border.addColorStop(0, 'rgba(225, 238, 255, 0.3)');
    border.addColorStop(0.5, 'rgba(225, 238, 255, 0.08)');
    border.addColorStop(1, rgba(accent, 0.28));
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();

    // engraved inner groove
    const ins = 6 * s;
    plaquePath(ctx, x + ins, y + ins, w - ins * 2, h - ins * 2, tip - ins * 0.6);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.stroke();
    plaquePath(ctx, x + ins + 0.5, y + ins + 1, w - ins * 2 - 1, h - ins * 2 - 1, tip - ins * 0.6);
    ctx.strokeStyle = 'rgba(210, 228, 255, 0.05)';
    ctx.stroke();

    // gem studs on the tips
    for (const dir of [-1, 1]) {
      const px = cx + dir * (w * 0.5 - tip * 0.42);
      ctx.fillStyle = 'rgba(200, 225, 255, 0.5)';
      drawDiamond(ctx, px, y + h * 0.5, 2.2 * s, 3.2 * s);
      ctx.fill();
    }
  }

  private drawLivesPlaque(ctx: CanvasRenderingContext2D, scene: RenderScene, s: number): void {
    const { width, hud, nowMs } = scene;
    const gemR = 17 * s;
    const spacing = 62 * s;
    const h = 72 * s;
    const w = spacing * hud.maxLives + h * 0.9;
    const cx = width * 0.5;
    const y = 22 * s;
    const cy = y + h * 0.5;

    this.drawPlaque(ctx, cx, y, w, h, s, LIFE_GEM);

    for (let i = 0; i < hud.maxLives; i++) {
      const gx = cx + (i - (hud.maxLives - 1) * 0.5) * spacing;
      const alive = i < hud.lives;
      const lostAt = this.lifeLostAt[i] ?? -1;
      const lostT = lostAt > 0 ? (nowMs - lostAt) / 700 : 2;

      drawGemSocket(ctx, gx, cy, gemR, !alive && lostT >= 1);

      if (alive) {
        const setAt = this.lifeSetAt[i] ?? 0;
        const st = (nowMs - setAt) / 420;
        if (st < 0) continue;
        const pop = st < 1 ? easeOutBack(st) : 1;
        const isLast = hud.lives === 1;
        const beat = isLast ? 0.5 + 0.5 * Math.sin(nowMs * 0.0065) : 0;
        // inner glow inside the recess
        const ig = ctx.createRadialGradient(gx, cy, 0, gx, cy, gemR * 1.6);
        ig.addColorStop(0, rgba(LIFE_GEM, 0.35 + beat * 0.25));
        ig.addColorStop(1, rgba(LIFE_GEM, 0));
        ctx.fillStyle = ig;
        ctx.beginPath();
        ctx.arc(gx, cy, gemR * 1.6, 0, Math.PI * 2);
        ctx.fill();
        const twinkle = 0.55 + 0.45 * Math.sin(nowMs * 0.0021 + i * 1.9);
        drawCutGem(ctx, gx, cy, gemR * pop, LIFE_GEM, {
          glow: 10 + beat * 16,
          sparkle: twinkle,
        });
        if (st < 1) {
          // setting flash
          ctx.save();
          ctx.globalAlpha = (1 - st) * 0.7;
          ctx.fillStyle = '#ffffff';
          octagon(ctx, gx, cy, gemR * (1 + st * 0.5));
          ctx.fill();
          ctx.restore();
        }
      } else if (lostT < 1) {
        // gem shatters out of its setting
        const e = easeOutCubic(lostT);
        ctx.save();
        ctx.globalAlpha = 1 - e;
        drawCutGem(ctx, gx, cy, gemR * (1 + e * 0.35), LIFE_GEM, { glow: 18 * (1 - e), sparkle: 0 });
        ctx.globalAlpha = (1 - lostT) * 0.9;
        ctx.fillStyle = '#ffffff';
        octagon(ctx, gx, cy, gemR * (0.6 + e * 0.9));
        ctx.globalAlpha = (1 - lostT) * 0.45;
        ctx.fill();
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + i;
          const dist = gemR * (0.6 + e * (1.8 + hash(k, i) * 1.4));
          const px = gx + Math.cos(a) * dist;
          const py = cy + Math.sin(a) * dist + e * e * 26 * s;
          ctx.globalAlpha = (1 - e) * 0.95;
          ctx.fillStyle = k % 3 === 0 ? '#ffffff' : shadeHex(LIFE_GEM, 0.2);
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(a + e * 4);
          ctx.beginPath();
          const sz = gemR * (0.16 + hash(k, i + 3) * 0.14);
          ctx.moveTo(0, -sz);
          ctx.lineTo(sz * 0.7, sz * 0.6);
          ctx.lineTo(-sz * 0.7, sz * 0.5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
    }
  }

  private drawTimerPlaque(ctx: CanvasRenderingContext2D, scene: RenderScene, s: number): void {
    const { width, hud, nowMs } = scene;
    const h = 72 * s;
    const w = 236 * s;
    const cx = width * 0.5;
    const y = 22 * s;
    const secs = Math.max(0, Math.ceil(hud.timeLeftSec));
    const urgent = secs <= 10 && hud.phase === 'playing';
    const accent = urgent ? LIFE_GEM : '#ffc95c';

    this.drawPlaque(ctx, cx, y, w, h, s, accent);

    const mins = Math.floor(secs / 60);
    const rem = String(secs % 60).padStart(2, '0');
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const pulse = urgent ? 1 + 0.06 * Math.max(0, Math.sin(nowMs * 0.0125)) : 1;
    ctx.translate(cx, y + h * 0.47);
    ctx.scale(pulse, pulse);
    ctx.font = `600 ${Math.round(30 * s)}px ${FONT_SERIF}`;
    const g = ctx.createLinearGradient(0, -16 * s, 0, 16 * s);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, urgent ? '#ffb3c6' : '#ffe2a6');
    ctx.fillStyle = g;
    ctx.shadowColor = rgba(accent, 0.55);
    ctx.shadowBlur = 16;
    drawTrackedText(ctx, `${mins}:${rem}`, 0, 0, 2 * s);
    ctx.restore();

    // remaining-time light channel inlaid along the base
    const frac = Math.max(0, Math.min(1, hud.timeLeftSec / 60));
    const chW = w - h * 1.2;
    const chX = cx - chW * 0.5;
    const chY = y + h - 13 * s;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(chX, chY, chW, 2);
    ctx.fillStyle = 'rgba(210, 228, 255, 0.08)';
    ctx.fillRect(chX, chY + 2, chW, 1);
    const lw = chW * frac;
    const lg = ctx.createLinearGradient(chX, 0, chX + chW, 0);
    lg.addColorStop(0, rgba(accent, 0.6));
    lg.addColorStop(1, accent);
    ctx.fillStyle = lg;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 8;
    ctx.fillRect(chX + (chW - lw) * 0.5, chY, lw, 2);
    ctx.restore();
  }

  private drawScore(ctx: CanvasRenderingContext2D, scene: RenderScene, s: number): void {
    const { hud, nowMs } = scene;
    const x = 40 * s;
    const best = hud.mode === 'classic' ? Math.max(hud.bestClassic, hud.score) : Math.max(hud.bestZen, hud.score);
    const pt = (nowMs - this.scorePopAt) / 260;
    const pop = pt < 1 ? 1 + 0.12 * (1 - easeOutCubic(pt)) : 1;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    ctx.font = `700 ${Math.round(10 * s)}px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(170, 215, 255, 0.55)';
    drawTrackedText(ctx, 'PUNTI', x + 2, 40 * s, 3.4 * s);

    const size = Math.round(52 * s);
    ctx.translate(x, 92 * s);
    ctx.scale(pop, pop);
    ctx.font = `600 ${size}px ${FONT_SERIF}`;
    const g = ctx.createLinearGradient(0, -size * 0.8, 0, 0);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#a9dcff');
    ctx.fillStyle = g;
    ctx.shadowColor = 'rgba(100, 190, 255, 0.4)';
    ctx.shadowBlur = 18;
    ctx.fillText(String(hud.score), 0, 0);
    ctx.restore();

    ctx.save();
    const ry = 116 * s;
    ctx.fillStyle = rgba('#ffc95c', 0.8);
    drawDiamond(ctx, x + 4, ry - 4 * s, 3 * s, 4 * s);
    ctx.fill();
    ctx.font = `600 ${Math.round(11 * s)}px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(200, 214, 238, 0.55)';
    ctx.textAlign = 'left';
    drawTrackedText(ctx, `RECORD  ${best}`, x + 14 * s, ry, 1.8 * s);
    ctx.restore();
  }

  private drawMenuTitle(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, nowMs } = scene;
    const cx = width * 0.5;
    const titleY = Math.max(108, Math.min(168, height * 0.165));
    const size = Math.round(Math.max(38, Math.min(66, width * 0.043)));
    const tracking = size * 0.14;
    const key = `${size}`;

    // Cache the engraved wordmark in an offscreen canvas (needed for the light sweep)
    if (!this.titleCache || this.titleCache.key !== key) {
      const c = document.createElement('canvas');
      const g = c.getContext('2d');
      if (g) {
        g.font = `600 ${size}px ${FONT_SERIF}`;
        const tw = Math.ceil(measureTracked(g, 'PRISM CLEAVE', tracking)) + 40;
        const th = Math.ceil(size * 1.6);
        c.width = tw;
        c.height = th;
        this.titleCache = { key, canvas: c, w: tw, h: th };
      }
    }
    const tc = this.titleCache;
    if (tc) {
      const g = tc.canvas.getContext('2d');
      if (g) {
        g.clearRect(0, 0, tc.w, tc.h);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = `600 ${size}px ${FONT_SERIF}`;
        const grad = g.createLinearGradient(0, tc.h * 0.2, 0, tc.h * 0.8);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.55, '#dcebff');
        grad.addColorStop(1, '#8cc2ff');
        g.fillStyle = grad;
        drawTrackedText(g, 'PRISM CLEAVE', tc.w / 2, tc.h / 2, tracking);
        // periodic prismatic light sweep across the letters
        const period = 6200;
        const p = (nowMs % period) / period;
        if (p < 0.32) {
          const sx = -tc.w * 0.3 + (p / 0.32) * tc.w * 1.6;
          g.globalCompositeOperation = 'source-atop';
          const sg = g.createLinearGradient(sx - 70, 0, sx + 70, tc.h);
          sg.addColorStop(0, 'rgba(255,255,255,0)');
          sg.addColorStop(0.42, 'rgba(180,240,255,0.0)');
          sg.addColorStop(0.5, 'rgba(255,255,255,0.95)');
          sg.addColorStop(0.58, 'rgba(210,190,255,0.0)');
          sg.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = sg;
          g.fillRect(0, 0, tc.w, tc.h);
          g.globalCompositeOperation = 'source-over';
        }
      }
      ctx.save();
      ctx.shadowColor = 'rgba(110, 190, 255, 0.3)';
      ctx.shadowBlur = 26;
      ctx.drawImage(tc.canvas, cx - tc.w / 2, titleY - tc.h / 2);
      ctx.restore();
    }

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 11px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(170, 215, 255, 0.58)';
    drawTrackedText(ctx, 'CRYSTAL MOTION ARCADE', cx, titleY - size * 0.86, 4.6);

    const ruleY = titleY + size * 0.78;
    const half = Math.min(200, width * 0.15);
    for (const dir of [-1, 1]) {
      const g = ctx.createLinearGradient(cx + dir * 14, ruleY, cx + dir * half, ruleY);
      g.addColorStop(0, 'rgba(160, 215, 255, 0.5)');
      g.addColorStop(1, 'rgba(160, 215, 255, 0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + dir * 14, ruleY);
      ctx.lineTo(cx + dir * half, ruleY);
      ctx.stroke();
    }
    drawCutGem(ctx, cx, ruleY, 6.5, ICE, { glow: 10, sparkle: 0.5 + 0.5 * Math.sin(nowMs * 0.003) });
    ctx.restore();
  }

  private drawCanvasHud(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, hud, nowMs } = scene;
    this.trackHudState(hud, nowMs);
    const s = this.uiScale(width, height);

    if (hud.phase === 'menu') {
      this.drawMenuTitle(ctx, scene);
      return;
    }

    if (hud.phase === 'lab') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${Math.round(26 * s)}px ${FONT_SERIF}`;
      ctx.fillStyle = '#eef4ff';
      drawTrackedText(ctx, 'SENSOR LAB', width * 0.5, 64 * s, 5 * s);
      ctx.font = `700 ${Math.round(11 * s)}px ${FONT_UI}`;
      ctx.fillStyle = rgba(ICE, 0.75);
      drawTrackedText(ctx, `BERSAGLI COLPITI  ${hud.labHits}`, width * 0.5, 96 * s, 3 * s);
      ctx.font = `500 ${Math.round(12.5 * s)}px ${FONT_UI}`;
      ctx.fillStyle = 'rgba(196, 210, 235, 0.55)';
      ctx.fillText('Rombo bianco: filtro 1€   ·   Rombo rosa: sensore grezzo   ·   Taglia la gemma per calibrare', width * 0.5, height - 40 * s);
      ctx.restore();
      return;
    }

    if (hud.phase === 'playing' || hud.phase === 'paused') {
      this.drawScore(ctx, scene, s);
      if (hud.mode === 'classic') this.drawLivesPlaque(ctx, scene, s);
      else this.drawTimerPlaque(ctx, scene, s);
    }
  }
}
