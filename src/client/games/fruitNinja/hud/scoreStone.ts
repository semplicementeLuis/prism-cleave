import { FloatBody, HUD_FLOATS, type Pose } from '../../../world/floatBody.js';
import { mulberry32, type Rng } from '../../../world/random.js';
import { deviceRatio, drawEngraved, drawSprite, fontsEpoch, FONT_SERIF, FONT_UI, hudWidth, measureTracked, type RockSprite, type RockSpec } from '../../../world/rockSprite.js';
import type { RenderScene } from '../renderer.js';
import { SettledRockSprite } from '../../../world/spriteCache.js';
import { hudActions, type HudFrame } from './hudSignals.js';
import type { LightMotes } from './lightMotes.js';
import type { ScoreLedger } from './scoreLedger.js';

const VW = 240, VH = 130;
// Outline a little taller than the prototype (92 → 100) so ≥ 14 px labels at 1080p still breathe (ruling R9).
const SPEC: RockSpec = { vw: VW, vh: VH, thickness: 13, outline: { cx: 120, cy: 58, w: 222, h: 100, seed: 12, jag: 0.06, points: 32 } };
/** Label size in rock units: 12.5 × (≈280 px / 240) ≈ 14.6 px at 1920×1080. */
const LABEL = 12.5;
const GLOW_SEC = 0.6;
const ARRIVAL_KICK = 14;
const FADE_SEC = 0.2; // ≤ 200 ms, also under reduced motion

const inPlay = (phase: string): boolean => phase === 'playing' || phase === 'paused';
const showScore = (phase: string): boolean => phase === 'playing' || phase === 'paused' || phase === 'gameover';

/** Where the score stone sits (CSS px, sprite box). Pure: shared with the layout tests. */
export function scoreStoneBox(viewW: number, ui: number): { x: number; y: number; w: number; h: number } {
  const w = hudWidth(0.17, ui, 180); // 15% in the brief, enlarged for legible labels (R9)
  const h = (w * VH) / VW;
  const u = w / VW;
  const margin = 0.02 * viewW;
  // outline left / top edges (rock x≈9, y≈8) on the margin
  return { x: margin - 9 * u, y: margin - 8 * u, w, h };
}

/** Top-left score stone: engraved "PUNTI", lit number, engraved "RECORD n". Light motes fly into it. */
export class ScoreStone {
  private body = new FloatBody(HUD_FLOATS.score);
  private readonly motion: number;
  private rng: Rng = mulberry32(0x5c0e);
  private sprite: RockSprite | null = null;
  private bakes = new SettledRockSprite();
  private textCanvas: HTMLCanvasElement | null = null;
  private textKey = '';
  private x = 0; private y = 0; private w = 0; private h = 0; private ui = 1;

  private motes: LightMotes | null = null;
  private ledger: ScoreLedger | null = null;
  private phase = '';
  private prev: HudFrame | null = null;
  private score = 0;
  private best = 0;
  private glow = 0;
  private vis = 0;

  constructor(motion = 1) {
    this.motion = motion;
  }

  layout(w: number, _h: number, ui: number, nowMs = performance.now()): void {
    this.ui = ui;
    const b = scoreStoneBox(w, ui);
    this.x = b.x; this.y = b.y; this.w = b.w; this.h = b.h;
    // re-bake only once the size has settled; meanwhile the old sprite is blitted at the new size
    this.sprite = this.bakes.get(SPEC, this.w / VW, deviceRatio(), nowMs);
  }

  /** Where light motes fly to: the middle of the engraved number, in CSS px. */
  target(): { x: number; y: number } {
    return { x: this.x + this.w * 0.5, y: this.y + this.h * (64 / VH) };
  }

  sync(scene: RenderScene, motes: LightMotes, ledger: ScoreLedger): void {
    const hud = scene.hud;
    this.motes = motes;
    this.ledger = ledger;
    const frame: HudFrame = { phase: hud.phase, mode: hud.mode, lives: hud.lives, score: hud.score };
    const act = hudActions(this.prev, frame);
    this.prev = frame;
    this.phase = hud.phase;
    if (act.flushLight) {
      // leaving play, or a new run (incl. a restart from the phone while playing/paused)
      if (act.newGame) ledger.reset();
      else ledger.flush();
      motes.clear();
    }
    if (inPlay(hud.phase)) {
      const to = this.target();
      for (const ev of scene.events) {
        if (ev.type !== 'slice') continue;
        ledger.send(ev.points);
        motes.spawn({ x: ev.x, y: ev.y }, to, ev.color, ev.points, this.rng);
      }
    }
    this.score = ledger.display(hud.score);
    this.best = Math.max(hud.mode === 'classic' ? hud.bestClassic : hud.bestZen, hud.score);
  }

  update(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));
    this.body.step(dt);
    this.glow = Math.max(0, this.glow - dt / GLOW_SEC);
    this.vis = showScore(this.phase) ? Math.min(1, this.vis + dt / FADE_SEC) : Math.max(0, this.vis - dt / FADE_SEC);
    // light freezes with the world while paused
    if (this.phase !== 'playing' || !this.motes || !this.ledger) return;
    const to = this.target();
    for (const a of this.motes.step(dt)) {
      this.ledger.arrive(a.points);
      this.glow = 1;
      const dx = to.x - a.fromX, dy = to.y - a.fromY;
      const d = Math.hypot(dx, dy) || 1;
      this.body.kick((dx / d) * ARRIVAL_KICK * this.ui, (dy / d) * ARRIVAL_KICK * this.ui, (this.rng() - 0.5) * 6, this.motion);
    }
  }

  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void {
    if (!this.sprite || this.vis <= 0) return;
    const scale = this.sprite.scale;
    const glowStep = Math.round(this.glow * 12);
    const key = `${this.score}|${this.best}|${glowStep}|${scale.toFixed(3)}|${fontsEpoch()}`;
    if (key !== this.textKey || !this.textCanvas) {
      this.textKey = key;
      const cw = Math.max(1, Math.ceil(VW * scale));
      const ch = Math.max(1, Math.ceil(VH * scale));
      if (!this.textCanvas) this.textCanvas = document.createElement('canvas');
      if (this.textCanvas.width !== cw) this.textCanvas.width = cw;
      if (this.textCanvas.height !== ch) this.textCanvas.height = ch;
      const g = this.textCanvas.getContext('2d');
      if (g) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cw, ch);
        g.setTransform(scale, 0, 0, scale, 0, 0);
        drawEngraved(g, 'PUNTI', 120, 33, { font: FONT_UI, size: LABEL, tracking: 4.5, lit: false });
        const num = String(this.score);
        g.font = `600 46px ${FONT_SERIF}`;
        const fit = Math.min(1, 204 / Math.max(1, measureTracked(g, num, 1.5)));
        drawEngraved(g, num, 120, 79, { font: FONT_SERIF, size: 46 * fit, tracking: 1.5 * fit, lit: true, glow: glowStep / 12 });
        drawEngraved(g, `RECORD ${this.best}`, 120, 100, { font: FONT_UI, size: LABEL, tracking: 2, lit: false });
      }
    }
    const p = this.body.pose(t, parX, parY, motion);
    ctx.save();
    ctx.globalAlpha *= this.vis;
    ctx.translate(this.x + this.w / 2 + p.x + shake.x, this.y + this.h / 2 + p.y + shake.y);
    ctx.rotate((p.rotDeg * Math.PI) / 180);
    drawSprite(ctx, this.sprite, this.w);
    if (this.textCanvas) ctx.drawImage(this.textCanvas, -this.w / 2, -this.h / 2, this.w, this.h);
    ctx.restore();
  }
}
