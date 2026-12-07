import { FloatBody, HUD_FLOATS, type Pose } from '../../../world/floatBody.js';
import { deviceRatio, drawEngraved, drawSprite, FONT_UI, hudWidth, renderRockSprite, type RockSprite, type RockSpec } from '../../../world/rockSprite.js';

/** A pointer press counts as a click on the pebble only if it moved less than 6 px. */
export const TAP_MAX_PX = 6;
export function isTap(down: { x: number; y: number }, up: { x: number; y: number }): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) < TAP_MAX_PX;
}

const VW = 90, VH = 84;
const FADE_SEC = 0.2;
const SPEC: RockSpec = { vw: VW, vh: VH, thickness: 9, outline: { cx: 45, cy: 36, w: 76, h: 56, seed: 31, jag: 0.08, points: 22 } };

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Small pause pebble, top-right. Visible (and clickable) only while playing. */
export class PausePebble {
  /** Set by the renderer each frame; hitTest is false while hidden. */
  visible = false;
  private body = new FloatBody(HUD_FLOATS.pause);
  private sprite: RockSprite | null = null;
  private x = 0; private y = 0; private w = 0; private h = 0;
  /** Fade 0..1; the pebble fades in/out (≤ 200 ms, same under reduced motion) instead of cutting out. */
  private alpha = 0;

  layout(w: number, _h: number, ui: number): void {
    const margin = 0.02 * w;
    this.w = hudWidth(0.054, ui, 52);
    this.h = (this.w * VH) / VW;
    this.x = w - margin - this.w;
    this.y = margin;
    const scale = (this.w / VW) * deviceRatio();
    if (!this.sprite || Math.abs(this.sprite.scale - scale) > 1e-3) {
      const s = renderRockSprite(SPEC, scale);
      const g = s.canvas.getContext('2d');
      if (g) {
        g.setTransform(scale, 0, 0, scale, 0, 0);
        for (const bx of [35, 48]) {
          g.fillStyle = 'rgba(220, 230, 255, 0.16)';
          roundRect(g, bx + 0.7, 27.8, 5, 17, 1);
          g.fill();
          g.fillStyle = '#08070b';
          roundRect(g, bx, 27, 5, 17, 1);
          g.fill();
        }
      }
      this.sprite = s;
    }
  }

  hitTest(x: number, y: number): boolean {
    if (!this.visible || this.w <= 0) return false;
    // the top face only (outline box), generous by a few px
    const u = this.w / VW;
    const pad = 4;
    return x >= this.x + 7 * u - pad && x <= this.x + 83 * u + pad && y >= this.y + 8 * u - pad && y <= this.y + 73 * u + pad;
  }

  update(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));
    this.body.step(dt);
    this.alpha = this.visible ? Math.min(1, this.alpha + dt / FADE_SEC) : Math.max(0, this.alpha - dt / FADE_SEC);
  }

  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void {
    if (!this.sprite || this.alpha <= 0) return;
    const p = this.body.pose(t, parX, parY, motion);
    const u = this.w / VW;
    ctx.save();
    ctx.globalAlpha *= this.alpha;
    ctx.translate(this.x + this.w / 2 + p.x + shake.x, this.y + this.h / 2 + p.y + shake.y);
    ctx.rotate((p.rotDeg * Math.PI) / 180);
    drawSprite(ctx, this.sprite, this.w);
    ctx.scale(u, u);
    ctx.translate(-VW / 2, -VH / 2);
    drawEngraved(ctx, 'P', 45, 58, { font: FONT_UI, size: 8, tracking: 0, lit: false });
    ctx.restore();
  }
}
