import { FloatBody, HUD_FLOATS, type Pose } from '../../../world/floatBody.js';
import { mulberry32, type Rng } from '../../../world/random.js';
import { deviceRatio, drawEngraved, drawSprite, FONT_SERIF, FONT_UI, hudWidth, measureTracked, renderRockSprite, type RockSprite, type RockSpec } from '../../../world/rockSprite.js';
import type { RenderScene } from '../renderer.js';
import type { LightMotes } from './lightMotes.js';
import type { ScoreLedger } from './scoreLedger.js';

const VW = 240, VH = 130;
const SPEC: RockSpec = { vw: VW, vh: VH, thickness: 13, outline: { cx: 120, cy: 56, w: 222, h: 92, seed: 12, jag: 0.06, points: 32 } };
const GLOW_SEC = 0.6;
const ARRIVAL_KICK = 14;
const FADE_SEC = 0.25;

const inPlay = (phase: string): boolean => phase === 'playing' || phase === 'paused';

/** Top-left score stone: engraved "PUNTI", lit number, engraved "RECORD n". Light motes fly into it. */
export class ScoreStone {
  private body = new FloatBody(HUD_FLOATS.score);
  private readonly motion: number;
  private rng: Rng = mulberry32(0x5c0e);
  private sprite: RockSprite | null = null;
  private x = 0; private y = 0; private w = 0; private h = 0; private ui = 1;

  private motes: LightMotes | null = null;
  private ledger: ScoreLedger | null = null;
  private phase = '';
  private score = 0;
  private best = 0;
  private glow = 0;
  private vis = 0;

  constructor(motion = 1) {
    this.motion = motion;
  }

  layout(w: number, _h: number, ui: number): void {
    this.ui = ui;
    this.w = hudWidth(0.15, ui, 160);
    this.h = (this.w * VH) / VW;
    const u = this.w / VW;
    const margin = 0.02 * w;
    this.x = margin - 9 * u; // outline left edge (rock x≈9) on the margin
    this.y = margin - 10 * u; // outline top edge (rock y≈10) on the margin
    const scale = u * deviceRatio();
    if (!this.sprite || Math.abs(this.sprite.scale - scale) > 1e-3) this.sprite = renderRockSprite(SPEC, scale);
  }

  /** Where light motes fly to: the middle of the engraved number, in CSS px. */
  target(): { x: number; y: number } {
    return { x: this.x + this.w * 0.5, y: this.y + this.h * 0.58 };
  }

  sync(scene: RenderScene, motes: LightMotes, ledger: ScoreLedger): void {
    const hud = scene.hud;
    this.motes = motes;
    this.ledger = ledger;
    const wasInPlay = inPlay(this.phase);
    this.phase = hud.phase;
    if (wasInPlay && !inPlay(hud.phase)) {
      ledger.flush();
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
    this.vis = inPlay(this.phase) ? Math.min(1, this.vis + dt / FADE_SEC) : Math.max(0, this.vis - dt / FADE_SEC);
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
    const p = this.body.pose(t, parX, parY, motion);
    const u = this.w / VW;
    ctx.save();
    ctx.globalAlpha *= this.vis;
    ctx.translate(this.x + this.w / 2 + p.x + shake.x, this.y + this.h / 2 + p.y + shake.y);
    ctx.rotate((p.rotDeg * Math.PI) / 180);
    drawSprite(ctx, this.sprite, this.w);
    ctx.scale(u, u);
    ctx.translate(-VW / 2, -VH / 2);
    drawEngraved(ctx, 'PUNTI', 120, 34, { font: FONT_UI, size: 12, tracking: 4.5, lit: false });
    const num = String(this.score);
    ctx.font = `600 46px ${FONT_SERIF}`;
    const fit = Math.min(1, 204 / Math.max(1, measureTracked(ctx, num, 1.5)));
    drawEngraved(ctx, num, 120, 80, { font: FONT_SERIF, size: 46 * fit, tracking: 1.5 * fit, lit: true, glow: this.glow });
    drawEngraved(ctx, `RECORD ${this.best}`, 120, 98, { font: FONT_UI, size: 9.5, tracking: 2.4, lit: false });
    ctx.restore();
  }
}
