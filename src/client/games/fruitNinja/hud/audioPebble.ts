import { FloatBody, HUD_FLOATS, type Pose } from '../../../world/floatBody.js';
import { LIT_TEXT } from '../../../world/palette.js';
import { deviceRatio, drawEngraved, drawSprite, fillTracked, fontsEpoch, FONT_UI, measureTracked, type RockSprite, type RockSpec } from '../../../world/rockSprite.js';
import { SettledRockSprite } from '../../../world/spriteCache.js';
import { pausePebbleBox, type HudBox } from './pausePebble.js';
import { scoreStoneBox } from './scoreStone.js';

/*
 * Top-left audio pebble: the gear pebble's twin (same rock size, float family and engraving), with
 * an engraved speaker that is lit while the sound is on and crossed / unlit when muted. Under it,
 * only in mouse mode, a faint engraved "MODALITÀ MOUSE" line. Hidden while playing (the in-play
 * HUD stays at three fragments); in pause it sits beside the score stone, which owns the corner.
 */

const VW = 90, VH = 84;
const FADE_SEC = 0.2;
// same rock family as the gear pebble, its own silhouette
const SPEC: RockSpec = { vw: VW, vh: VH, thickness: 9, outline: { cx: 45, cy: 36, w: 76, h: 56, seed: 47, jag: 0.08, points: 22 } };

export const MOUSE_LABEL_TEXT = 'MODALITÀ MOUSE';
/** Label size in CSS px: ≥ 14 px at every size (information text). */
export const MOUSE_LABEL_PX = 14;
/** Widest the label is ever drawn (scaled down if a font renders wider); the layout reserves it. */
export const MOUSE_LABEL_W = 160;
const MOUSE_LABEL_H = 20;
const MOUSE_LABEL_TRACK = 1.6;

const SCORE_GAP_PX = 18;

export type AudioSlot = 'hidden' | 'corner' | 'score';

/** Where the audio pebble lives in a phase: hidden in play, beside the score stone in pause and game over. */
export function audioPebbleSlot(phase: string): AudioSlot {
  if (phase === 'playing') return 'hidden';
  if (phase === 'paused' || phase === 'gameover') return 'score';
  return 'corner';
}

/** The mouse-mode line shows only with the pebble in its corner (not in play, not in pause). */
export function mouseLabelVisible(phase: string, mouseMode: boolean): boolean {
  return mouseMode && audioPebbleSlot(phase) === 'corner';
}

/** Audio pebble box (CSS px, before float / hover): the gear pebble mirrored, or beside the score stone. */
export function audioPebbleBox(viewW: number, ui: number, slot: Exclude<AudioSlot, 'hidden'>): HudBox {
  const gear = pausePebbleBox(viewW, ui);
  if (slot === 'score') {
    const s = scoreStoneBox(viewW, ui);
    // both float / hover margins (2 × 8 px) plus a hair of air between the two stones
    return { x: s.x + s.w + SCORE_GAP_PX, y: gear.y, w: gear.w, h: gear.h };
  }
  return { x: viewW - gear.x - gear.w, y: gear.y, w: gear.w, h: gear.h };
}

/** The mouse-mode label: one engraved line just under the corner pebble. */
export function mouseLabelBox(viewW: number, ui: number): HudBox {
  const p = audioPebbleBox(viewW, ui, 'corner');
  const u = p.w / VW;
  return { x: p.x + 7 * u, y: p.y + p.h + 2, w: MOUSE_LABEL_W, h: MOUSE_LABEL_H };
}

function engrave(ctx: CanvasRenderingContext2D, trace: () => void, mode: 'fill' | 'stroke', lit: number, lineW = 0): void {
  const paint = () => (mode === 'fill' ? ctx.fill() : ctx.stroke());
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = lineW;
  // lower-right lip catching the key light, then the dark cut
  ctx.save();
  ctx.translate(0.7, 0.8);
  trace();
  ctx.fillStyle = ctx.strokeStyle = 'rgba(220, 230, 255, 0.2)';
  paint();
  ctx.restore();
  trace();
  ctx.fillStyle = ctx.strokeStyle = '#08070b';
  paint();
  if (lit > 0.01) {
    // crystal light filling the cut (#fff → #e4d8ff → #9b7cff, top to bottom)
    const g = ctx.createLinearGradient(0, 22, 0, 46);
    g.addColorStop(0, LIT_TEXT[0]);
    g.addColorStop(0.5, LIT_TEXT[1]);
    g.addColorStop(1, LIT_TEXT[2]);
    ctx.save();
    ctx.globalAlpha *= lit;
    trace();
    ctx.fillStyle = ctx.strokeStyle = g;
    paint();
    ctx.restore();
  }
}

/** Top-left audio pebble (A). State is pushed in by HostPage (muted, mouseMode) and the renderer (phase). */
export class AudioPebble {
  /** Requested by the renderer each frame from the phase; hitTest is false while hidden. */
  visible = false;
  muted = false;
  mouseMode = false;
  hovered = false;
  /** Keyboard focus on the accessible button lights the pebble like a hover. */
  focused = false;
  pressed = false;
  private body = new FloatBody(HUD_FLOATS.audio);
  private sprite: RockSprite | null = null;
  private bakes = new SettledRockSprite();
  private slot: Exclude<AudioSlot, 'hidden'> = 'corner';
  private wantSlot: Exclude<AudioSlot, 'hidden'> = 'corner';
  private viewW = 0; private ui = 1;
  private x = 0; private y = 0; private w = 0; private h = 0;
  private alpha = 0;
  /** Seconds the pebble has been asked to show: it appears only after the score stone's fade. */
  private shownFor = 0;
  private labelAlpha = 0;
  private hoverAmt = 0;
  private pressAmt = 0;
  private litAmt = 1;
  private labelW = 0;
  private labelFont = '';

  layout(w: number, _h: number, ui: number, phase: string, nowMs = performance.now()): void {
    this.viewW = w;
    this.ui = ui;
    const slot = audioPebbleSlot(phase);
    this.visible = slot !== 'hidden';
    if (slot !== 'hidden') this.wantSlot = slot;
    // the pebble never jumps while seen: it fades out, changes place, fades back in
    if (this.alpha <= 0) this.slot = this.wantSlot;
    this.place();
    this.sprite = this.bakes.get(SPEC, this.w / VW, deviceRatio(), nowMs);
  }

  private place(): void {
    const b = audioPebbleBox(this.viewW, this.ui, this.slot);
    this.x = b.x; this.y = b.y; this.w = b.w; this.h = b.h;
  }

  /** The visible slot (for the accessible button over it). */
  currentSlot(): Exclude<AudioSlot, 'hidden'> {
    return this.slot;
  }

  hitTest(x: number, y: number): boolean {
    if (!this.visible || this.alpha < 0.5 || this.w <= 0 || this.slot !== this.wantSlot) return false;
    const u = this.w / VW;
    const pad = 4;
    return x >= this.x + 7 * u - pad && x <= this.x + 83 * u + pad && y >= this.y + 8 * u - pad && y <= this.y + 73 * u + pad;
  }

  triggerPress(motion = 1): void {
    this.pressAmt = 1;
    this.body.kick(0, 6, -4, motion);
  }

  update(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));
    this.body.step(dt);
    const settled = this.slot === this.wantSlot;
    this.shownFor = this.visible ? this.shownFor + dt : 0;
    const show = this.visible && settled && this.shownFor >= FADE_SEC;
    this.alpha = show ? Math.min(1, this.alpha + dt / FADE_SEC) : Math.max(0, this.alpha - dt / FADE_SEC);
    if (this.alpha <= 0 && !settled) {
      this.slot = this.wantSlot;
      this.place();
    }
    const label = show && this.mouseMode && this.slot === 'corner';
    this.labelAlpha = label ? Math.min(1, this.labelAlpha + dt / FADE_SEC) : Math.max(0, this.labelAlpha - dt / FADE_SEC);
    if (!this.visible) {
      this.hovered = false;
      this.pressed = false;
    }
    const lit = this.hovered || this.focused;
    this.hoverAmt += ((lit ? 1 : 0) - this.hoverAmt) * Math.min(1, dt * 14);
    this.pressAmt += ((this.pressed ? 1 : 0) - this.pressAmt) * Math.min(1, dt * 18);
    this.litAmt += ((this.muted ? 0 : 1) - this.litAmt) * Math.min(1, dt * 12);
  }

  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void {
    if (!this.sprite || this.alpha <= 0) return;
    const p = this.body.pose(t, parX, parY, motion);
    const u = this.w / VW;
    const m = motion > 0 ? 1 : 0;
    const s = 1 + (0.09 * this.hoverAmt - 0.11 * this.pressAmt) * m;
    const pressY = 2.5 * this.pressAmt * m;
    ctx.save();
    ctx.globalAlpha *= this.alpha;
    ctx.translate(this.x + this.w / 2 + p.x + shake.x, this.y + this.h / 2 + p.y + pressY + shake.y);
    ctx.save();
    ctx.rotate((p.rotDeg * Math.PI) / 180);
    ctx.scale(s, s);
    drawSprite(ctx, this.sprite, this.w);
    ctx.scale(u, u);
    ctx.translate(-VW / 2, -VH / 2);
    this.drawSpeaker(ctx);
    drawEngraved(ctx, 'A', 45, 59, {
      font: FONT_UI,
      size: 9.5,
      tracking: 0,
      lit: this.hoverAmt > 0.05,
      litAlpha: this.hoverAmt,
    });
    ctx.restore();
    // the mouse-mode line floats with the pebble (translation only: text stays level)
    if (this.labelAlpha > 0.01) this.drawLabel(ctx, -this.w / 2 + 7 * u, this.h / 2 + 2);
    ctx.restore();
  }

  private drawSpeaker(ctx: CanvasRenderingContext2D): void {
    // lit while the sound is on; hover / focus adds a little light either way
    const lit = Math.min(1, 0.85 * this.litAmt + 0.3 * this.hoverAmt);
    const body = () => {
      ctx.beginPath();
      ctx.moveTo(29, 30);
      ctx.lineTo(34.5, 30);
      ctx.lineTo(42, 23.5);
      ctx.lineTo(42, 44.5);
      ctx.lineTo(34.5, 38);
      ctx.lineTo(29, 38);
      ctx.closePath();
    };
    engrave(ctx, body, 'fill', lit);
    if (this.litAmt > 0.02) {
      ctx.save();
      ctx.globalAlpha *= this.litAmt;
      const waves = () => {
        ctx.beginPath();
        ctx.arc(43, 34, 6, -0.75, 0.75);
        ctx.moveTo(43 + 11 * Math.cos(-0.8), 34 + 11 * Math.sin(-0.8));
        ctx.arc(43, 34, 11, -0.8, 0.8);
      };
      engrave(ctx, waves, 'stroke', lit, 2.4);
      ctx.restore();
    }
    if (this.litAmt < 0.98) {
      ctx.save();
      ctx.globalAlpha *= 1 - this.litAmt;
      const cross = () => {
        ctx.beginPath();
        ctx.moveTo(48, 29);
        ctx.lineTo(57, 39);
        ctx.moveTo(57, 29);
        ctx.lineTo(48, 39);
      };
      engrave(ctx, cross, 'stroke', 0.3 * this.hoverAmt, 2.4);
      ctx.restore();
    }
  }

  private drawLabel(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.globalAlpha *= this.labelAlpha;
    ctx.font = `600 ${MOUSE_LABEL_PX}px ${FONT_UI}`;
    const key = `${ctx.font}|${fontsEpoch()}`;
    if (this.labelFont !== key) {
      this.labelFont = key;
      this.labelW = measureTracked(ctx, MOUSE_LABEL_TEXT, MOUSE_LABEL_TRACK);
    }
    const k = this.labelW > MOUSE_LABEL_W ? MOUSE_LABEL_W / this.labelW : 1;
    ctx.translate(x, y + 15);
    ctx.scale(k, k);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    // an unlit engraving cut into nothing but light: dark wall, faint lit lip, low alpha
    ctx.globalAlpha *= 0.62;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    fillTracked(ctx, MOUSE_LABEL_TEXT, -0.5, -0.6, MOUSE_LABEL_TRACK);
    ctx.fillStyle = 'rgba(224, 232, 255, 0.4)';
    fillTracked(ctx, MOUSE_LABEL_TEXT, 0.7, 0.9, MOUSE_LABEL_TRACK);
    ctx.fillStyle = 'rgba(196, 186, 228, 0.78)';
    fillTracked(ctx, MOUSE_LABEL_TEXT, 0, 0, MOUSE_LABEL_TRACK);
    ctx.restore();
  }
}
