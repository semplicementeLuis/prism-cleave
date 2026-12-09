import { FloatBody, HUD_FLOATS, type Pose } from '../../../world/floatBody.js';
import { LIFE_GEMS } from '../../../world/palette.js';
import { mulberry32, type Rng } from '../../../world/random.js';
import { crystalPoint, deviceRatio, drawEngraved, drawSprite, fontsEpoch, FONT_SERIF, hudWidth, renderRockSprite, type RockSprite, type RockSpec } from '../../../world/rockSprite.js';
import { SettledRockSprite } from '../../../world/spriteCache.js';
import { drawCutGem } from '../../../ui/gemCanvas.js';
import { rgba } from '../../../ui/gemMath.js';
import type { RenderScene } from '../renderer.js';
import { hudActions, type HudFrame } from './hudSignals.js';
import { ejectGem, GEM_RISE_STAGGER_SEC, gemsToEject, newGem, riseGem, stepGem, type GemState } from './gemFlight.js';

const VW = 400, VH = 150;
const SOCK_X = [96, 200, 304];
const SOCK_Y = 62;
const R = 22;
const COUNT = 3;
const SPEC: RockSpec = { vw: VW, vh: VH, thickness: 16, vein: true, outline: { cx: 200, cy: 62, w: 372, h: 98, seed: 5, jag: 0.05, points: 32 } };

const EJECT_STAGGER = 0.08;
const SOCKET_FLASH = 0.85;
const SOCKET_DECAY = 1.3;
const HEARTBEAT_SEC = 1.1;
const LEAVE_SEC = 1.5;
const ZEN_SECONDS = 60;
const REDUCED_FADE_SEC = 0.2;
const RISE_WHEN_AWAY_BELOW = 0.3;

function bakeSockets(sp: RockSprite): void {
  const g = sp.canvas.getContext('2d');
  if (!g) return;
  g.setTransform(sp.scale, 0, 0, sp.scale, 0, 0);
  for (let i = 0; i < COUNT; i++) bakeSocket(g, i);
}

/** Where the lives slab sits (CSS px, sprite box). Pure: shared with the layout tests. */
export function livesRockBox(viewW: number, ui: number): { x: number; y: number; w: number; h: number } {
  const w = hudWidth(0.3, ui, 300);
  const h = (w * VH) / VW;
  // the slab's top edge (rock y≈13) sits one margin below the screen edge
  return { x: (viewW - w) / 2, y: 0.02 * viewW - (13 / VH) * h, w, h };
}

const easeInCubic = (p: number): number => p * p * p;

/** Carved socket: dark recess, druse lining in the gem colour, dark rim and lit lower-right lip. */
function bakeSocket(ctx: CanvasRenderingContext2D, i: number): void {
  const gx = SOCK_X[i], cy = SOCK_Y, col = LIFE_GEMS[i];
  const rr = R + 9;
  const rec = ctx.createRadialGradient(gx + 0.24 * rr, cy + 0.4 * rr, 0, gx + 0.24 * rr, cy + 0.4 * rr, 1.4 * rr);
  rec.addColorStop(0, '#1c1724');
  rec.addColorStop(1, '#040306');
  ctx.fillStyle = rec;
  ctx.beginPath();
  ctx.arc(gx, cy, rr, 0, Math.PI * 2);
  ctx.fill();
  const rng = mulberry32(i * 31 + 7);
  ctx.save();
  ctx.globalAlpha = 0.5;
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2 + rng() * 0.1;
    crystalPoint(ctx, gx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 2.4 + rng() * 1.6, 5 + rng() * 4, a - Math.PI / 2, col);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(gx, cy, R + 9.5, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(gx, cy, R + 11, -0.3, 2.2);
  ctx.strokeStyle = 'rgba(223, 232, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function softDisc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number): void {
  if (alpha <= 0.003) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(0.45, rgba(color, alpha * 0.55));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Top-centre basalt slab holding the three Prisma gems (Classic) or the countdown (Zen). */
export class LivesRock {
  private body = new FloatBody(HUD_FLOATS.lives);
  private readonly motion: number;
  private rng: Rng = mulberry32(0x11fe);
  private classicSprite: RockSprite | null = null;
  private zenSprite: RockSprite | null = null;
  private bakes = new SettledRockSprite();
  private countdownCanvas: HTMLCanvasElement | null = null;
  private countdownKey = '';
  private x = 0; private y = 0; private w = 0; private h = 0; private viewH = 0; private ui = 1;

  private gems: GemState[] = Array.from({ length: COUNT }, newGem);
  private sockGlow = [0, 0, 0];
  private pendingEjects: Array<{ i: number; delay: number }> = [];
  private lives = -1;
  private prev: HudFrame | null = null;
  private pendingRise: number[] | null = null;
  private phase = '';
  private mode = 'classic';
  private timeLeft = ZEN_SECONDS;
  /** 0 = in place, 1 = slid away into the geode. */
  private away = 1;

  constructor(motion = 1) {
    this.motion = motion;
  }

  layout(w: number, h: number, ui: number, nowMs = performance.now()): void {
    this.ui = ui;
    this.viewH = h;
    const b = livesRockBox(w, ui);
    this.x = b.x; this.y = b.y; this.w = b.w; this.h = b.h;
    // re-bake only once the size has settled; meanwhile the old sprites are blitted at the new size
    const s = this.bakes.get(SPEC, this.w / VW, deviceRatio(), nowMs, bakeSockets);
    if (s !== this.classicSprite) {
      this.classicSprite = s;
      this.zenSprite = null;
    }
  }

  screenCenter(): { x: number; y: number } {
    return { x: this.x + this.w / 2, y: this.y + this.h / 2 };
  }

  private kick(vx: number, vy: number, vr: number): void {
    this.body.kick(vx * this.ui, vy * this.ui, vr, this.motion);
  }

  sync(scene: RenderScene): void {
    const hud = scene.hud;
    const frame: HudFrame = { phase: hud.phase, mode: hud.mode, lives: hud.lives, score: hud.score };
    const act = hudActions(this.prev, frame);
    const prevPhase = this.prev?.phase ?? '';
    this.prev = frame;
    this.phase = hud.phase;
    this.mode = hud.mode;
    this.timeLeft = hud.timeLeftSec;
    const next = Math.max(0, hud.lives);

    if (this.lives < 0) {
      // first frame: sockets start empty; the first Classic run raises the gems
      this.lives = next;
      for (const g of this.gems) { g.mode = 'gone'; g.opacity = 0; }
    }

    if (act.newGame) {
      this.pendingRise = null;
      if (hud.mode === 'zen') {
        // Zen shows the countdown: empty the sockets silently, so the next Classic run raises all three
        this.pendingEjects = [];
        for (const g of this.gems) { g.mode = 'gone'; g.opacity = 0; }
      } else {
        this.pendingEjects = this.pendingEjects.filter((p) => !act.rise.includes(p.i));
        this.pendingRise = act.rise;
      }
      this.lives = next;
    }

    for (const ev of scene.events) {
      if (ev.type === 'lifeLost') {
        this.lose(Math.max(0, ev.lives));
      } else if (ev.type === 'livesRestored') {
        this.restore(Math.min(COUNT, Math.max(0, ev.lives)));
      }
    }
    if (next < this.lives) this.lose(next); // safety net: lives dropped without an event
    else if (next > this.lives && !act.newGame && hud.mode === 'classic' && hud.phase === 'playing') {
      this.restore(Math.min(COUNT, next));
    }

    if (act.eject.length > 0) {
      // game over with gems still set (a bomb): the slab must leave empty
      act.eject.forEach((i, k) => {
        if (this.gems[i].mode === 'gone' || this.pendingEjects.some((p) => p.i === i)) return;
        this.pendingEjects.push({ i, delay: k * EJECT_STAGGER });
      });
      this.lives = 0;
    }

    if (prevPhase !== this.phase && this.phase !== 'playing' && this.phase !== 'paused' && this.phase !== 'gameover') {
      this.away = 1; // menu / lab: gone; it will rise back in when play starts
    }
  }

  private startRise(indices: number[]): void {
    const u = this.w / VW || 1;
    const below = (this.viewH - (this.y + (SOCK_Y / VH) * this.h)) / u + 40;
    let k = 0;
    for (const i of indices) {
      const g = this.gems[i];
      if (!g || g.mode === 'set') continue;
      if (this.motion === 0) Object.assign(g, newGem()); // reduced motion: the gem is simply back
      else riseGem(g, k * GEM_RISE_STAGGER_SEC + 0.05, below, (i - 1) * -30);
      k++;
    }
  }

  private lose(next: number): void {
    const idx = gemsToEject(this.lives, next);
    idx.forEach((i, k) => this.pendingEjects.push({ i, delay: k * EJECT_STAGGER }));
    this.lives = Math.min(this.lives, next);
  }

  private restore(next: number): void {
    const target = Math.min(COUNT, Math.max(0, next));
    const missing: number[] = [];
    for (let i = 0; i < target; i++) {
      const g = this.gems[i];
      if (g && g.mode !== 'set' && g.mode !== 'rise') {
        missing.push(i);
      }
    }
    if (missing.length > 0) {
      this.pendingEjects = this.pendingEjects.filter((p) => !missing.includes(p.i));
      this.startRise(missing);
    }
    this.lives = Math.max(this.lives, target);
  }

  update(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.1, dtSec));
    this.body.step(dt);

    for (const p of this.pendingEjects) p.delay -= dt;
    const due = this.pendingEjects.filter((p) => p.delay <= 0);
    this.pendingEjects = this.pendingEjects.filter((p) => p.delay > 0);
    for (const { i } of due) {
      const g = this.gems[i];
      ejectGem(g, i, COUNT, this.rng);
      if (this.motion === 0) { g.mode = 'gone'; g.opacity = 0; } // reduced motion: no flight, just the socket flash
      this.sockGlow[i] = 1;
      this.kick(-(i - 1) * 8, 95, -(i - 1) * 22);
    }

    // gems rise once the slab is mostly back, so the beat is readable
    if (this.pendingRise && (this.away < RISE_WHEN_AWAY_BELOW || this.motion === 0)) {
      this.startRise(this.pendingRise);
      this.pendingRise = null;
    }

    this.gems.forEach((g, i) => {
      if (stepGem(g, dt) === 'settled' && this.mode === 'classic') {
        this.sockGlow[i] = 0.7;
        this.kick(0, -45, (i - 1) * 9);
      }
      this.sockGlow[i] = Math.max(0, this.sockGlow[i] - dt * SOCKET_DECAY);
    });

    const returning = this.phase === 'playing' || this.phase === 'paused' || this.phase === 'gameover';
    const leaveSec = this.motion === 0 ? REDUCED_FADE_SEC : LEAVE_SEC; // reduced motion: a short fade only
    if (returning) this.away = Math.max(0, this.away - dt / leaveSec);
  }

  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void {
    if (this.away >= 1 || !this.classicSprite) return;
    const zen = this.mode === 'zen';
    const sprite = zen ? this.zen() : this.classicSprite;
    if (!sprite) return;
    const p = this.body.pose(t, parX, parY, motion);
    const e = easeInCubic(this.away);
    const leaveY = motion * e * this.h * 0.6;
    const leaveRot = motion * 4 * this.away;
    const u = this.w / VW;

    ctx.save();
    ctx.globalAlpha *= 1 - this.away;
    ctx.translate(this.x + this.w / 2 + p.x + shake.x, this.y + this.h / 2 + p.y + leaveY + shake.y);
    ctx.rotate(((p.rotDeg + leaveRot) * Math.PI) / 180);
    drawSprite(ctx, sprite, this.w);
    ctx.scale(u, u);
    ctx.translate(-VW / 2, -VH / 2);
    if (zen) this.drawCountdown(ctx, t);
    else this.drawGems(ctx, t);
    ctx.restore();
  }

  private zen(): RockSprite | null {
    if (!this.zenSprite && this.classicSprite) this.zenSprite = renderRockSprite(SPEC, this.classicSprite.scale);
    return this.zenSprite;
  }

  private drawGems(ctx: CanvasRenderingContext2D, t: number): void {
    for (let i = 0; i < COUNT; i++) {
      const gx = SOCK_X[i], col = LIFE_GEMS[i], g = this.gems[i];
      softDisc(ctx, gx, SOCK_Y, (R + 4) * 1.7, col, this.sockGlow[i] * SOCKET_FLASH);
      if (g.mode === 'gone' || g.opacity <= 0.003) continue;
      const last = this.lives === 1 && i === 0 && g.mode === 'set';
      const beat = last ? 0.6 + 0.4 * Math.sin((t * Math.PI * 2) / HEARTBEAT_SEC) : 1;
      ctx.save();
      ctx.globalAlpha *= g.opacity;
      ctx.translate(gx + g.x, SOCK_Y + g.y);
      ctx.rotate((g.rotDeg * Math.PI) / 180);
      ctx.scale(g.scale, g.scale);
      softDisc(ctx, 0, 0, R * 1.45 * 1.5, col, 0.5 * beat);
      drawCutGem(ctx, 0, 0, R, col, { sides: 6, sparkle: 0.55 + 0.45 * Math.sin(t * 2.1 + i * 1.9) });
      ctx.restore();
    }
  }

  private drawCountdown(ctx: CanvasRenderingContext2D, t: number): void {
    const secs = Math.max(0, Math.ceil(this.timeLeft));
    const text = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    const frac = Math.max(0, Math.min(1, this.timeLeft / ZEN_SECONDS));
    let litAlpha = 0.35 + 0.65 * frac;
    let s = 1;
    if (secs <= 10 && this.phase === 'playing') {
      const beat = Math.max(0, Math.sin(t * Math.PI * 2));
      litAlpha = Math.min(1, litAlpha + 0.4 * beat);
      s = 1 + 0.06 * beat * this.motion;
    }
    const scale = this.zenSprite?.scale ?? 1;
    const alphaStep = Math.round(litAlpha * 20);
    const key = `${text}|${alphaStep}|${secs <= 10 ? 1 : 0}|${scale.toFixed(3)}|${fontsEpoch()}`;
    const bw = 180, bh = 80;
    if (key !== this.countdownKey || !this.countdownCanvas) {
      this.countdownKey = key;
      const cw = Math.max(1, Math.ceil(bw * scale));
      const ch = Math.max(1, Math.ceil(bh * scale));
      if (!this.countdownCanvas) this.countdownCanvas = document.createElement('canvas');
      if (this.countdownCanvas.width !== cw) this.countdownCanvas.width = cw;
      if (this.countdownCanvas.height !== ch) this.countdownCanvas.height = ch;
      const g = this.countdownCanvas.getContext('2d');
      if (g) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cw, ch);
        g.setTransform(scale, 0, 0, scale, 0, 0);
        drawEngraved(g, text, bw * 0.5, bh * 0.5 + 14, { font: FONT_SERIF, size: 40, tracking: 2, lit: true, litAlpha: alphaStep / 20, glow: secs <= 10 ? 0.4 : 0 });
      }
    }
    ctx.save();
    ctx.translate(VW / 2, SOCK_Y);
    ctx.scale(s, s);
    if (this.countdownCanvas) ctx.drawImage(this.countdownCanvas, -bw * 0.5, -bh * 0.5, bw, bh);
    ctx.restore();
  }
}
