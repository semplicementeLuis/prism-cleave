import { FILL_LIGHT, KEY_LIGHT, SKY } from './palette.js';
import { mulberry32 } from './random.js';
import { SettledKeys } from './spriteCache.js';
import { rgba } from '../ui/gemMath.js';

/*
 * The world behind everything: deep violet-slate sky with stars and nebulae, the cold key light
 * leaking in from off-frame top-left, distant rock fragments, dust, and the great geode below the
 * screen (violet glow + backlit crystal rim teeth). Port of `drawBg` in design-lab.html.
 *
 * Per frame this only blits caches and fills two radial gradients; everything static is baked on
 * resize. No filter, no shadowBlur, no per-frame canvas creation.
 */

const TAU = Math.PI * 2;
/** Offscreen pad (CSS px) around the star field and rim caches: covers parallax and camera shake. */
const PAD = 40;
const BREATH_PERIOD = 9;

/* ---------------- pure helpers (unit-tested) ---------------- */

/** Geode glow strength: 1 when calm, 0.6 while playing, breathing on a 9 s period (static at motion 0). */
export function geodeGlowStrength(t: number, calm: boolean, motion: number): number {
  const base = calm ? 1 : 0.6;
  const breath = motion > 0 ? 0.85 + 0.15 * Math.sin((TAU * t) / BREATH_PERIOD) : 1;
  return base * breath;
}

export interface DustMote { x: number; y: number; vx: number; wob: number; wobW: number; ph: number }

/** Dust motes in [0,1]²; y = u^0.6 biases them toward the geode at the bottom. */
export function buildDust(count: number, seed: number): DustMote[] {
  const r = mulberry32(seed);
  return Array.from({ length: count }, () => ({
    x: r(),
    y: Math.pow(r(), 0.6),
    vx: (r() - 0.5) * 0.006,
    wob: 0.004 + r() * 0.012,
    wobW: TAU / (14 + r() * 22),
    ph: r() * TAU,
  }));
}

/** Normalised mote position at time t. Pure in t; frozen at motion 0. */
export function dustPosition(d: DustMote, t: number, motion: number): { x: number; y: number } {
  const tt = motion > 0 ? t : 0;
  const x = d.x + d.vx * tt + d.wob * 0.6 * Math.sin(tt * d.wobW * 0.7 + d.ph * 1.7);
  const y = d.y + d.wob * Math.sin(tt * d.wobW + d.ph);
  return { x: x - Math.floor(x), y: Math.min(1, Math.max(0, y)) };
}

export interface FarRock {
  x: number; y: number; size: number; rot: number; spin: number; spinW: number;
  vx: number; depth: number; shape: number[]; ph: number;
}

/** 7 distant fragments: size is a fraction of W, depth 0.3–0.8 scales light and parallax. */
export function buildFarRocks(seed: number): FarRock[] {
  const r = mulberry32(seed);
  return Array.from({ length: 7 }, () => {
    const n = 6 + Math.floor(r() * 3);
    return {
      x: r() * 1.1,
      y: 0.15 + r() * 0.6,
      size: 0.008 + r() * 0.022,
      rot: r() * TAU,
      spin: 0.02 + r() * 0.015, // ≤ ~2°: keeps the baked key/fill rims facing their lights
      spinW: TAU / (40 + r() * 40),
      vx: (r() - 0.5) * 0.004,
      depth: 0.3 + r() * 0.5,
      shape: Array.from({ length: n }, () => 0.6 + r() * 0.45),
      ph: r() * TAU,
    };
  });
}

export interface RimTooth { x: number; base: number; h: number; w: number; lean: number }

/** Crystal teeth along the geode rim: base on an arc from 1.035H (edges) to 0.98H (centre). */
export function buildRimTeeth(seed: number): RimTooth[] {
  const r = mulberry32(seed);
  const out: RimTooth[] = [];
  for (let x = -0.04; x < 1.04; x += 0.012 + r() * 0.018) {
    const arc = Math.max(0, 1 - Math.pow((x - 0.5) / 0.62, 2));
    out.push({
      x,
      base: 1.035 - arc * 0.055,
      h: 0.025 + r() * 0.055 * (0.6 + arc * 0.6),
      w: 0.01 + r() * 0.014,
      lean: (r() - 0.5) * 0.5 + (x - 0.5) * 0.4,
    });
  }
  return out;
}

/* ---------------- the sky ---------------- */

interface RockSprite { canvas: HTMLCanvasElement; half: number }

function makeCanvas(wCss: number, hCss: number, dpr: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(wCss * dpr));
  c.height = Math.max(1, Math.ceil(hCss * dpr));
  const g = c.getContext('2d');
  g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [c, g];
}

export class GeodeSky {
  /** Viewport (CSS px) the sky is drawn at. */
  private w = 0;
  private h = 0;
  /** Viewport (CSS px) and dpr the caches were baked at; blits scale bw×bh → w×h until a re-bake. */
  private bw = 0;
  private bh = 0;
  private dpr = 1;
  private settle = new SettledKeys();
  private bakedKey = '';
  private stars: HTMLCanvasElement | null = null;
  private rimBody: HTMLCanvasElement | null = null;
  private rimEdge: HTMLCanvasElement | null = null;
  private rimTop = 0;
  private readonly rocks: FarRock[] = buildFarRocks(777);
  private rockSprites: RockSprite[] = [];
  private readonly dust = buildDust(90, 4242);
  private readonly teeth = buildRimTeeth(99);
  /** Soft radial glows baked once into small 256×256 sprites (GPU bilinear upscale). */
  private keyGlowSprite: HTMLCanvasElement | null = null;
  private geodeGlowSprite: HTMLCanvasElement | null = null;

  /**
   * Follow the viewport. The three big caches and the rock sprites are re-baked only once a new
   * size has held for SETTLE_MS (like the card sprites): during a resize drag the old caches are
   * drawn stretched to the new size. Cheap to call every frame.
   */
  resize(w: number, h: number, dpr: number, nowMs = performance.now()): void {
    const skyDpr = Math.min(dpr, 1.25);
    this.w = w;
    this.h = h;
    const want = `${w}x${h}@${skyDpr}`;
    const key = this.stars ? this.settle.pick('sky', want, nowMs, want === this.bakedKey) : want;
    if (key === this.bakedKey && this.stars) return;
    this.settle.pick('sky', key, nowMs, true);
    this.bakedKey = key;
    this.bw = w;
    this.bh = h;
    this.dpr = skyDpr;
    this.buildStars();
    this.buildRim();
    this.buildRocks();
  }

  private buildStars(): void {
    const { bw: W, bh: H } = this;
    const [c, g] = makeCanvas(W + PAD * 2, H + PAD * 2, this.dpr);
    this.stars = c;
    if (!g) return;
    const base = g.createRadialGradient(W * 0.45 + PAD, H * 0.35 + PAD, 0, W * 0.5 + PAD, H * 0.5 + PAD, Math.max(W, H) * 0.85);
    base.addColorStop(0, SKY[0]);
    base.addColorStop(1, SKY[1]);
    g.fillStyle = base;
    g.fillRect(0, 0, W + PAD * 2, H + PAD * 2);
    // faint violet nebulae (plus one cold wisp near the key light)
    g.globalCompositeOperation = 'lighter';
    const nebulae: Array<[number, number, number, number, number, number, number]> = [
      [120, 90, 230, 0.11, 0.3, 0.4, 0.55],
      [60, 40, 130, 0.14, 0.78, 0.62, 0.5],
      [90, 130, 255, 0.05, 0.12, 0.1, 0.35],
    ];
    for (const [r, gg, b, a, x, y, rr] of nebulae) {
      const n = g.createRadialGradient(x * W + PAD, y * H + PAD, 0, x * W + PAD, y * H + PAD, W * rr);
      n.addColorStop(0, `rgba(${r},${gg},${b},${a})`);
      n.addColorStop(1, `rgba(${r},${gg},${b},0)`);
      g.fillStyle = n;
      g.fillRect(0, 0, W + PAD * 2, H + PAD * 2);
    }
    const R = mulberry32(4242);
    const count = Math.round((W * H) / 700);
    for (let i = 0; i < count; i++) {
      const x = R() * (W + PAD * 2);
      const y = R() * (H + PAD * 2);
      const s = R() < 0.03 ? 1.5 : R() * 0.9 + 0.2;
      g.fillStyle = `rgba(232,236,255,${(R() * 0.6 + 0.12).toFixed(2)})`;
      g.fillRect(x, y, s, s);
    }
  }

  private toothPath(g: CanvasRenderingContext2D, c: RimTooth, closed: boolean): void {
    const { bw: W, bh: H } = this;
    const bx = c.x * W + PAD;
    const by = c.base * H - this.rimTop;
    const tw = c.w * W;
    const tipX = bx + c.lean * tw;
    const tipY = by - c.h * H;
    g.beginPath();
    if (closed) {
      g.moveTo(bx - tw, by + H * 0.05);
      g.lineTo(bx - tw, by);
      g.lineTo(tipX, tipY);
      g.lineTo(bx + tw, by);
      g.lineTo(bx + tw, by + H * 0.05);
      g.closePath();
    } else {
      g.moveTo(bx - tw, by);
      g.lineTo(tipX, tipY);
      g.lineTo(bx + tw, by);
    }
  }

  /** Two caches: opaque tooth bodies, and their backlit edges (occluded by later teeth) to breathe. */
  private buildRim(): void {
    const { bw: W, bh: H } = this;
    this.rimTop = Math.floor(Math.min(...this.teeth.map((c) => (c.base - c.h) * H)) - PAD);
    const ch = H + PAD - this.rimTop;
    const [body, gb] = makeCanvas(W + PAD * 2, ch, this.dpr);
    const [edge, ge] = makeCanvas(W + PAD * 2, ch, this.dpr);
    this.rimBody = body;
    this.rimEdge = edge;
    if (!gb || !ge) return;
    ge.strokeStyle = 'rgb(150,115,255)';
    ge.lineWidth = 1;
    ge.lineJoin = 'round';
    gb.lineJoin = 'round';
    for (const c of this.teeth) {
      // body: opaque, but lighter violet toward the tip, as if the glow shone through it
      const bx = c.x * W + PAD;
      const by = c.base * H - this.rimTop;
      const tw = c.w * W;
      const tipX = bx + c.lean * tw;
      const tipY = by - c.h * H;
      const fill = gb.createLinearGradient(0, tipY, 0, by);
      fill.addColorStop(0, '#3b2b6b');
      fill.addColorStop(0.35, '#1c1434');
      fill.addColorStop(1, '#0b0812');
      this.toothPath(gb, c, true);
      gb.fillStyle = fill;
      gb.fill();
      // the face turned toward the geode glow (below the centre) catches a little more light
      const litRight = bx < W * 0.5 + PAD;
      const side = litRight ? 1 : -1;
      const facetX = bx + side * tw * (0.15 + 0.25 * Math.abs(c.lean));
      gb.beginPath();
      gb.moveTo(tipX, tipY);
      gb.lineTo(facetX, by);
      gb.lineTo(bx + side * tw, by);
      gb.closePath();
      const face = gb.createLinearGradient(0, tipY, 0, by);
      face.addColorStop(0, 'rgba(150,120,255,0.22)');
      face.addColorStop(1, 'rgba(123,92,255,0.03)');
      gb.fillStyle = face;
      gb.fill();
      // internal facet line
      gb.beginPath();
      gb.moveTo(tipX, tipY);
      gb.lineTo(facetX, by);
      gb.strokeStyle = 'rgba(175,150,255,0.28)';
      gb.lineWidth = 0.7;
      gb.stroke();
      // lit edge on the glow side, a fainter lilac line on the other
      gb.beginPath();
      gb.moveTo(tipX, tipY);
      gb.lineTo(bx + side * tw, by);
      gb.strokeStyle = 'rgba(200,180,255,0.5)';
      gb.lineWidth = 0.9;
      gb.stroke();
      gb.beginPath();
      gb.moveTo(tipX, tipY);
      gb.lineTo(bx - side * tw, by);
      gb.strokeStyle = 'rgba(170,140,255,0.16)';
      gb.lineWidth = 0.7;
      gb.stroke();
      ge.globalCompositeOperation = 'destination-out';
      this.toothPath(ge, c, true);
      ge.fill();
      ge.globalCompositeOperation = 'source-over';
      this.toothPath(ge, c, false);
      ge.stroke();
    }
  }

  /** Each rock baked once at its base angle, lit by the two world lights (key TL, fill below). */
  private buildRocks(): void {
    const W = this.bw;
    this.rockSprites = this.rocks.map((r) => {
      const size = r.size * W;
      const half = size * 1.1 + 3;
      const [c, g] = makeCanvas(half * 2, half * 2, this.dpr);
      if (!g) return { canvas: c, half };
      g.translate(half, half);
      g.beginPath();
      r.shape.forEach((k, i) => {
        const a = (i / r.shape.length) * TAU + r.rot;
        const px = Math.cos(a) * size * k;
        const py = Math.sin(a) * size * k * 0.8;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.closePath();
      g.fillStyle = `rgba(20,16,28,${0.55 + r.depth * 0.4})`;
      g.fill();
      g.save();
      g.clip();
      const wash = g.createLinearGradient(0, -size, 0, size);
      wash.addColorStop(0.5, rgba(FILL_LIGHT, 0));
      wash.addColorStop(1, rgba(FILL_LIGHT, 0.16 * r.depth));
      g.fillStyle = wash;
      g.fillRect(-half, -half, half * 2, half * 2);
      g.restore();
      g.lineWidth = 1;
      g.lineJoin = 'round';
      const key = g.createLinearGradient(-size, -size, size * 0.6, size * 0.6);
      key.addColorStop(0, rgba(KEY_LIGHT, 0.35 * r.depth));
      key.addColorStop(0.5, rgba(KEY_LIGHT, 0));
      key.addColorStop(1, rgba(KEY_LIGHT, 0));
      g.strokeStyle = key;
      g.stroke();
      const fill = g.createLinearGradient(0, -size * 0.8, 0, size * 0.8);
      fill.addColorStop(0, rgba(FILL_LIGHT, 0));
      fill.addColorStop(0.55, rgba(FILL_LIGHT, 0));
      fill.addColorStop(1, rgba(FILL_LIGHT, 0.45 * r.depth));
      g.strokeStyle = fill;
      g.stroke();
      return { canvas: c, half };
    });
  }

  private ensureGlowSprites(): void {
    if (this.keyGlowSprite && this.geodeGlowSprite) return;
    const bake = (stops: Array<[number, string]>): HTMLCanvasElement => {
      const size = 256;
      const half = size * 0.5;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      if (g) {
        const grad = g.createRadialGradient(half, half, 0, half, half, half);
        for (const [pos, col] of stops) grad.addColorStop(pos, col);
        g.fillStyle = grad;
        g.fillRect(0, 0, size, size);
      }
      return c;
    };
    this.keyGlowSprite = bake([
      [0, 'rgba(210,222,255,0.2)'],
      [0.35, 'rgba(160,185,255,0.06)'],
      [1, 'rgba(160,185,255,0)'],
    ]);
    this.geodeGlowSprite = bake([
      [0, 'rgba(140,100,255,0.42)'],
      [0.45, 'rgba(100,60,210,0.13)'],
      [1, 'rgba(80,40,180,0)'],
    ]);
  }

  /** parX/parY in [-1, 1]; motion 0 = static world; calm = any phase but playing. */
  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, calm: boolean): void {
    const { w: W, h: H } = this;
    if (!this.stars || W <= 0) return;
    // baked size → drawn size (1 except during a resize drag, before the re-bake)
    const kx = W / Math.max(1, this.bw);
    const ky = H / Math.max(1, this.bh);
    const m = motion > 0 ? 1 : 0;
    const px = parX * m;
    const py = parY * m;
    this.ensureGlowSprites();
    ctx.save();

    // stars + nebulae: 2 px parallax
    ctx.drawImage(this.stars, -PAD - px * 2, -PAD - py * 1.5, W + PAD * 2, H + PAD * 2);

    ctx.globalCompositeOperation = 'lighter';
    // key light: a cold star just outside the frame, top-left; only its light leaks in
    const kgx = -W * 0.05 - px * 2;
    const kgy = -H * 0.1 - py * 1.5;
    const kr = W * 0.42;
    ctx.globalAlpha = m ? 0.9 + 0.1 * Math.sin(t * 1.3) : 1;
    ctx.drawImage(this.keyGlowSprite!, kgx - kr, kgy - kr, kr * 2, kr * 2);

    // geode glow below the screen, breathing
    const glow = geodeGlowStrength(t, calm, m);
    const gx = W * 0.5;
    const gy = H * 1.18;
    const gr = W * 0.62;
    ctx.globalAlpha = glow;
    ctx.drawImage(this.geodeGlowSprite!, gx - gr, gy - gr, gr * 2, gr * 2);

    // dust, denser near the geode
    ctx.fillStyle = 'rgb(200,180,255)';
    const dx = -px * 3;
    const dy = -py * 2;
    for (const d of this.dust) {
      const p = dustPosition(d, t, m);
      const tw = 0.5 + 0.5 * Math.sin((m ? t * 1.3 : 0) + d.ph);
      ctx.globalAlpha = (0.15 + 0.55 * p.y) * tw * 0.5;
      ctx.fillRect(p.x * W + dx, p.y * H + dy, 1.3, 1.3);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // far rocks: drift, a slight rock, up to 4 px parallax
    for (let i = 0; i < this.rocks.length; i++) {
      const r = this.rocks[i];
      const s = this.rockSprites[i];
      if (!s) continue;
      let xn = (r.x + r.vx * t * m) % 1.1;
      if (xn < 0) xn += 1.1;
      const x = (xn - 0.05) * W - px * r.depth * 5; // depth ≤ 0.8 → ≤ 4 px (spec §3: background 1–4 px)
      const y = r.y * H + m * Math.sin(t * 0.3 + r.ph) * 3 - py * r.depth * 4;
      const rot = m * r.spin * Math.sin(t * r.spinW + r.ph);
      const half = s.half * kx;
      ctx.save();
      ctx.translate(x, y);
      if (rot !== 0) ctx.rotate(rot);
      ctx.drawImage(s.canvas, -half, -half, half * 2, half * 2);
      ctx.restore();
    }

    // the rim of the great geode: backlit crystal teeth, 4 px parallax
    if (this.rimBody && this.rimEdge) {
      const ox = -PAD * kx - px * 4;
      const oy = this.rimTop * ky - py * 3;
      const rw = (this.bw + PAD * 2) * kx;
      const rh = (this.bh + PAD - this.rimTop) * ky;
      ctx.drawImage(this.rimBody, ox, oy, rw, rh);
      ctx.globalAlpha = 0.35 * glow;
      ctx.drawImage(this.rimEdge, ox, oy, rw, rh);
    }
    ctx.restore();
  }
}
