import { FloatBody, HUD_FLOATS, type Pose } from '../../../world/floatBody.js';
import { deviceRatio, drawEngraved, drawSprite, FONT_UI, hudWidth, type RockSprite, type RockSpec } from '../../../world/rockSprite.js';
import { SettledRockSprite } from '../../../world/spriteCache.js';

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

function drawGear(ctx: CanvasRenderingContext2D, cx: number, cy: number, rOuter: number, rInner: number, teeth: number, holeR: number, rotRad: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.beginPath();
  const step = (Math.PI * 2) / (teeth * 2);
  for (let i = 0; i < teeth * 2; i++) {
    const a0 = i * step - step * 0.3;
    const a1 = i * step + step * 0.3;
    const r = i % 2 === 0 ? rOuter : rInner;
    if (i === 0) ctx.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
    else ctx.lineTo(Math.cos(a0) * r, Math.sin(a0) * r);
    ctx.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
  }
  ctx.closePath();
  // Cut out center hole (even-odd fill)
  ctx.moveTo(holeR, 0);
  ctx.arc(0, 0, holeR, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
  ctx.restore();
}

export interface HudBox { x: number; y: number; w: number; h: number }

/** Where the top-right pebble sits (CSS px, before float/hover). Pure: shared with the layout tests. */
export function pausePebbleBox(viewW: number, ui: number): HudBox {
  const margin = 0.02 * viewW;
  const w = hudWidth(0.072, ui, 72);
  const h = (w * VH) / VW;
  return { x: viewW - margin - w, y: margin, w, h };
}

/** Top-right pebble: Pause (|| / P) while playing, animated Settings gear (S) while paused. */
export class PausePebble {
  /** Set by the renderer each frame; hitTest is false while hidden. */
  visible = false;
  mode: 'pause' | 'settings' = 'pause';
  hovered = false;
  pressed = false;
  private body = new FloatBody(HUD_FLOATS.pause);
  private sprite: RockSprite | null = null;
  private bakes = new SettledRockSprite();
  private x = 0; private y = 0; private w = 0; private h = 0;
  /** Fade 0..1; the pebble fades in/out (≤ 200 ms, same under reduced motion) instead of cutting out. */
  private alpha = 0;
  private hoverAmt = 0;
  private pressAmt = 0;
  /** 0 = pause, 1 = settings; eases with a spin/pop on mode switch. */
  private settingsMix = 0;
  private gearSpinRad = 0;

  layout(w: number, _h: number, ui: number, nowMs = performance.now()): void {
    const b = pausePebbleBox(w, ui);
    this.x = b.x; this.y = b.y; this.w = b.w; this.h = b.h;
    // re-bake only once the size has settled; meanwhile the old sprite is blitted at the new size
    this.sprite = this.bakes.get(SPEC, this.w / VW, deviceRatio(), nowMs);
  }

  hitTest(x: number, y: number): boolean {
    if (!this.visible || this.w <= 0) return false;
    // the top face only (outline box), generous by a few px
    const u = this.w / VW;
    const pad = 4;
    return x >= this.x + 7 * u - pad && x <= this.x + 83 * u + pad && y >= this.y + 8 * u - pad && y <= this.y + 73 * u + pad;
  }

  triggerPress(motion = 1): void {
    this.pressAmt = 1;
    this.body.kick(0, 6, 4, motion);
  }

  update(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));
    this.body.step(dt);
    this.alpha = this.visible ? Math.min(1, this.alpha + dt / FADE_SEC) : Math.max(0, this.alpha - dt / FADE_SEC);
    if (!this.visible) {
      this.hovered = false;
      this.pressed = false;
    }
    const hTarget = this.hovered ? 1 : 0;
    const pTarget = this.pressed ? 1 : 0;
    this.hoverAmt += (hTarget - this.hoverAmt) * Math.min(1, dt * 14);
    this.pressAmt += (pTarget - this.pressAmt) * Math.min(1, dt * 18);
    const mTarget = this.mode === 'settings' ? 1 : 0;
    this.settingsMix += (mTarget - this.settingsMix) * Math.min(1, dt * 11);
    if (this.mode === 'settings' && this.hovered) {
      this.gearSpinRad += dt * 1.4;
    }
  }

  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void {
    if (!this.sprite || this.alpha <= 0) return;
    const p = this.body.pose(t, parX, parY, motion);
    const u = this.w / VW;
    const m = motion > 0 ? 1 : 0;
    // Subtle pulse during mode transition (peaks at settingsMix = 0.5)
    const transPulse = Math.sin(this.settingsMix * Math.PI) * 0.12 * m;
    const s = 1 + (0.09 * this.hoverAmt - 0.11 * this.pressAmt) * m + transPulse;
    const pressY = 2.5 * this.pressAmt * m;
    ctx.save();
    ctx.globalAlpha *= this.alpha;
    ctx.translate(this.x + this.w / 2 + p.x + shake.x, this.y + this.h / 2 + p.y + pressY + shake.y);
    ctx.rotate((p.rotDeg * Math.PI) / 180);
    ctx.scale(s, s);
    drawSprite(ctx, this.sprite, this.w);
    ctx.scale(u, u);
    ctx.translate(-VW / 2, -VH / 2);

    const pauseVis = Math.max(0, 1 - this.settingsMix * 1.6);
    const gearVis = Math.max(0, (this.settingsMix - 0.35) / 0.65);

    if (pauseVis > 0.01) {
      ctx.save();
      ctx.globalAlpha *= pauseVis;
      for (const bx of [35, 48]) {
        ctx.fillStyle = 'rgba(220, 230, 255, 0.16)';
        roundRect(ctx, bx + 0.7, 27.8, 5, 17, 1);
        ctx.fill();
        ctx.fillStyle = '#08070b';
        roundRect(ctx, bx, 27, 5, 17, 1);
        ctx.fill();
        if (this.hoverAmt > 0.02) {
          ctx.fillStyle = `rgba(170, 140, 255, ${0.22 * this.hoverAmt})`;
          roundRect(ctx, bx, 27, 5, 17, 1);
          ctx.fill();
        }
      }
      drawEngraved(ctx, 'P', 45, 59, {
        font: FONT_UI,
        size: 9.5,
        tracking: 0,
        lit: this.hoverAmt > 0.05,
        litAlpha: this.hoverAmt,
      });
      ctx.restore();
    }

    if (gearVis > 0.01) {
      ctx.save();
      ctx.globalAlpha *= gearVis;
      const gScale = 0.75 + 0.25 * gearVis;
      const rot = (1 - gearVis) * -1.4 + this.gearSpinRad * m;
      ctx.translate(45, 34);
      ctx.scale(gScale, gScale);
      ctx.translate(-45, -34);
      ctx.fillStyle = 'rgba(220, 230, 255, 0.2)';
      drawGear(ctx, 45.7, 34.8, 13.5, 9.8, 8, 4.8, rot);
      ctx.fillStyle = '#08070b';
      drawGear(ctx, 45, 34, 13.5, 9.8, 8, 4.8, rot);
      if (this.hoverAmt > 0.02) {
        ctx.fillStyle = `rgba(170, 140, 255, ${0.32 * this.hoverAmt})`;
        drawGear(ctx, 45, 34, 13.5, 9.8, 8, 4.8, rot);
      }
      ctx.restore();
      ctx.save();
      ctx.globalAlpha *= gearVis;
      drawEngraved(ctx, 'S', 45, 59, {
        font: FONT_UI,
        size: 9.5,
        tracking: 0,
        lit: this.hoverAmt > 0.05,
        litAlpha: this.hoverAmt,
      });
      ctx.restore();
    }

    ctx.restore();
  }
}
