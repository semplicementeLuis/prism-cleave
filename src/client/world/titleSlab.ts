import { FloatBody, HUD_FLOATS } from './floatBody.js';
import { deviceRatio, drawEngraved, fillTracked, fontsEpoch, FONT_SERIF, FONT_UI, renderRockSprite, type RockSprite } from './rockSprite.js';

const TITLE = 'PRISM CLEAVE';
const EYEBROW = 'CRYSTAL MOTION ARCADE';
/** The old title sweep ran for 0.32 of a 6.2 s period. */
const GLINT_SEC = 0.32 * 6.2;
const GLINT_MIN_GAP_SEC = 5;
const THICK = 10;

/**
 * True when the slab's tilt reaches its leftmost extreme: the rotation velocity turns from − to +
 * while the slab leans left (negative rotation). That is when the key star (top-left) glints on it.
 */
export function glintDue(prevRotDeg: number, rotDeg: number, prevVel: number, vel: number): boolean {
  return prevVel < 0 && vel >= 0 && Math.min(prevRotDeg, rotDeg) < 0;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/** "PRISM CLEAVE" engraved and lit on a wide thin floating slab; the star glints at the leftmost tilt. */
export class TitleSlab {
  private body = new FloatBody(HUD_FLOATS.title);
  private cx = 0; private cy = 0;
  private vw = 0; private vh = 0;
  private size = 40;
  private eyebrow = 12;
  private titleY = 0;
  private key = '';
  private sprite: RockSprite | null = null;
  /** Opaque lit letters only (sweep mask) and a reusable scratch canvas for the glint. */
  private mask: HTMLCanvasElement | null = null;
  private scratch: HTMLCanvasElement | null = null;
  private prevRot = 0;
  private prevVel = 0;
  private glintAt = -Infinity;

  layout(w: number, h: number): void {
    this.vw = Math.round(Math.min(w * 0.5, 720));
    this.size = Math.round(Math.max(30, Math.min(56, this.vw * 0.074)));
    this.eyebrow = Math.round(Math.max(11, Math.min(15, (14 * h) / 1080)));
    const oh = this.size * 2.2;
    this.vh = Math.ceil(oh + THICK + 6);
    this.cx = w * 0.5;
    const titleMid = Math.max(108, Math.min(168, h * 0.165));
    this.cy = titleMid - this.size * 0.15;
    this.titleY = 3 + oh * 0.8;
    const dpr = deviceRatio();
    const key = `${this.vw}x${this.vh}@${dpr}#${fontsEpoch()}`;
    if (key === this.key) return;
    this.key = key;
    this.bake(dpr, oh);
  }

  private bake(dpr: number, oh: number): void {
    const vw = this.vw;
    this.sprite = renderRockSprite(
      { vw, vh: this.vh, thickness: THICK, outline: { cx: vw / 2, cy: 3 + oh / 2, w: (vw - 6) / 1.035, h: oh / 1.035, seed: 41, jag: 0.035, points: 44 } },
      dpr,
    );
    const g = this.sprite.canvas.getContext('2d');
    if (g) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawEngraved(g, EYEBROW, vw / 2, 3 + oh * 0.33, { font: FONT_UI, size: this.eyebrow, tracking: this.eyebrow * 0.36, lit: false });
      drawEngraved(g, TITLE, vw / 2, this.titleY, { font: FONT_SERIF, size: this.size, tracking: this.size * 0.14, lit: true });
    }
    const { width, height } = this.sprite.canvas;
    this.mask = makeCanvas(width, height);
    this.scratch = makeCanvas(width, height);
    const m = this.mask.getContext('2d');
    if (m) {
      m.setTransform(dpr, 0, 0, dpr, 0, 0);
      m.font = `600 ${this.size}px ${FONT_SERIF}`;
      m.textAlign = 'center';
      m.textBaseline = 'alphabetic';
      m.fillStyle = '#ffffff';
      fillTracked(m, TITLE, vw / 2, this.titleY, this.size * 0.14);
    }
  }

  draw(ctx: CanvasRenderingContext2D, t: number, dt: number, parX: number, parY: number, motion: number): void {
    const s = this.sprite;
    if (!s) return;
    const p = this.body.pose(t, parX, parY, motion);
    if (dt > 0) {
      const vel = (p.rotDeg - this.prevRot) / dt;
      if (motion > 0 && glintDue(this.prevRot, p.rotDeg, this.prevVel, vel) && t - this.glintAt >= GLINT_MIN_GAP_SEC) this.glintAt = t;
      this.prevVel = vel;
      this.prevRot = p.rotDeg;
    }

    ctx.save();
    ctx.translate(this.cx + p.x, this.cy + p.y);
    ctx.rotate((p.rotDeg * Math.PI) / 180);
    const x0 = -this.vw / 2, y0 = -this.vh / 2;
    ctx.drawImage(s.canvas, x0, y0, this.vw, this.vh);

    const k = (t - this.glintAt) / GLINT_SEC;
    if (motion > 0 && k >= 0 && k < 1 && this.mask && this.scratch) {
      const g = this.scratch.getContext('2d');
      if (g) {
        const W = this.scratch.width, H = this.scratch.height;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'source-over';
        g.clearRect(0, 0, W, H);
        const sx = -W * 0.3 + k * W * 1.6;
        const band = H * 0.9;
        const sg = g.createLinearGradient(sx - band, 0, sx + band, H);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.42, 'rgba(228,216,255,0)');
        sg.addColorStop(0.5, 'rgba(255,255,255,0.95)');
        sg.addColorStop(0.58, 'rgba(228,216,255,0)');
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = sg;
        g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(this.mask, 0, 0);
        g.globalCompositeOperation = 'source-over';
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(this.scratch, x0, y0, this.vw, this.vh);
      }
    }
    ctx.restore();
  }
}
