import type { ControllerState } from '../../input/controllerPipeline.js';
import { rgba, shadeHex } from '../../ui/gemMath.js';
import { drawCutGem } from '../../ui/gemCanvas.js';
import { motionScale, type Pose } from '../../world/floatBody.js';
import { CardSplits, drawGeodeCard, GeodeCardSprites } from '../../world/geodeCard.js';
import { deviceRatio, fillTracked as drawTrackedText, FONT_SERIF, FONT_UI } from '../../world/rockSprite.js';
import { GeodeSky } from '../../world/sky.js';
import { TitleSlab } from '../../world/titleSlab.js';
import { LightMotes } from './hud/lightMotes.js';
import { LivesRock } from './hud/livesRock.js';
import { PausePebble } from './hud/pausePebble.js';
import { ScoreLedger } from './hud/scoreLedger.js';
import { ScoreStone } from './hud/scoreStone.js';
import {
  menuCardFootprint,
  menuCardRect,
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

const ICE = '#8fe3ff';

/* ------------------------------------------------------------------ */
/* Path helpers                                                        */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/* Renderer                                                            */
/* ------------------------------------------------------------------ */

export class FruitNinjaRenderer {

  // Geode HUD: three floating basalt fragments + the light that flies to the score
  private readonly motion = motionScale();
  private readonly sky = new GeodeSky();
  readonly pausePebble = new PausePebble();
  private readonly livesRock = new LivesRock(this.motion);
  private readonly scoreStone = new ScoreStone(this.motion);
  private readonly motes = new LightMotes();
  private readonly ledger = new ScoreLedger();
  private hudLayoutKey = '';
  private hudLastMs = -1;

  // Menu world: title slab, half-geode cards and their split when cut
  private readonly title = new TitleSlab();
  private readonly cardSprites = new GeodeCardSprites();
  private readonly splits = new CardSplits(this.motion);
  /** Cards seen last frame (refs; a removed entity is never mutated again). */
  private prevCards = new Map<number, FruitEntity>();
  private curCards = new Map<number, FruitEntity>();
  private bgLastMs = -1;
  private fxLastMs = -1;

  /** Layer 1 (BEHIND Three.js 3D WebGL canvas): the geode sky + carved cards */
  renderBackground(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, nowMs, hud } = scene;
    const t = nowMs * 0.001;

    ctx.save();
    ctx.translate(scene.shakeX, scene.shakeY);

    const ctrl = scene.controller;
    const hasPtr = ctrl.connected || ctrl.source === 'mouse';
    const parX = hasPtr ? (ctrl.x - 0.5) * 2 : 0;
    const parY = hasPtr ? (ctrl.y - 0.5) * 2 : 0;
    const calm = hud.phase !== 'playing'; // menu, pause, game over, lab (spec §4.1)
    this.sky.resize(width, height, deviceRatio());
    this.sky.draw(ctx, t, parX, parY, this.motion, calm);

    // time stops: the world darkens behind the frozen fruit
    if (hud.phase === 'paused' || hud.phase === 'gameover') {
      ctx.fillStyle = hud.phase === 'paused' ? 'rgba(2, 4, 10, 0.45)' : 'rgba(2, 4, 10, 0.28)';
      ctx.fillRect(-30, -30, width + 60, height + 60);
    }

    const dt = this.bgLastMs < 0 ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.bgLastMs) * 0.001));
    this.bgLastMs = nowMs;
    if (hud.phase === 'menu') {
      this.title.layout(width, height); // re-bakes only on size / dpr / web-font change
      this.title.draw(ctx, t, dt, parX, parY, this.motion);
    }

    const view = { parX, parY, motion: this.motion, viewportW: width };
    for (const entity of scene.entities) {
      if (entity.menuAction) drawGeodeCard(ctx, entity, nowMs, this.cardSprites, view);
    }
    // scene.frozenEntities (paused fruit) are 3D-only: renderer3d draws them static; no 2D layer.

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
    // in pause the frozen world (VFX, light texts) is a backdrop: never over the pause cards
    if (scene.hud.phase === 'paused') this.clipOutCards(ctx, scene);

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
      // free text in space is made of light: no outline, a halo in the fruit's colour
      const hex = ft.color.startsWith('#') ? ft.color : ICE;
      ctx.font = `700 ${ft.size}px ${FONT_SERIF}`;
      ctx.shadowColor = rgba(hex, 0.85);
      ctx.shadowBlur = ft.size * 0.45;
      ctx.fillStyle = shadeHex(hex, 0.45);
      ctx.fillText(ft.text, 0, 0);
      ctx.shadowBlur = 0;
      ctx.globalAlpha *= 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ft.text, 0, 0);
      if (ft.subtext) {
        ctx.globalAlpha = Math.min(1, ratio * 1.6);
        ctx.font = `700 ${Math.round(ft.size * 0.36)}px ${FONT_UI}`;
        const sy = ft.size * 0.86;
        ctx.shadowColor = rgba(hex, 0.8);
        ctx.shadowBlur = ft.size * 0.25;
        ctx.fillStyle = '#f4f0ff';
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

    // a cut card splits in two; the rest of its row fades (spec §4.6)
    const dt = this.fxLastMs < 0 ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.fxLastMs) * 0.001));
    this.fxLastMs = nowMs;
    this.syncCardSplits(scene);
    this.splits.step(dt);
    if (this.splits.active) {
      ctx.save();
      ctx.translate(scene.shakeX, scene.shakeY);
      this.splits.draw(ctx, this.cardSprites);
      ctx.restore();
    }

    this.drawBladeTrail(ctx, scene.trail, nowMs);
    this.drawCanvasHud(ctx, scene);
    this.drawPointerReticle(ctx, scene.controller, width, height, scene.showLabOverlay || scene.hud.phase === 'lab');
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

  /** Clip the current context to everything except the geode cards (even-odd hole per card footprint). */
  private clipOutCards(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    ctx.beginPath();
    ctx.rect(-60, -60, scene.width + 120, scene.height + 120);
    for (const e of scene.entities) {
      const r = menuCardRect(e, scene.nowMs, scene.width, this.motion);
      if (!r) continue;
      const c = menuCardFootprint(r);
      ctx.rect(c.x, c.y, c.w, c.h);
    }
    ctx.clip('evenodd');
  }

  /** Cards that vanished since last frame: the cut one splits, the others fade. */
  private syncCardSplits(scene: RenderScene): void {
    const prev = this.prevCards;
    const cur = this.curCards;
    cur.clear();
    for (const e of scene.entities) if (e.menuAction) cur.set(e.id, e);
    for (const [id, e] of prev) {
      if (cur.has(id)) continue;
      const cut = scene.events.find((ev) => ev.type === 'cardSliced' && ev.id === id);
      if (cut && cut.type === 'cardSliced') this.splits.add(e, cut.dirX, cut.dirY);
      else this.splits.fade(e);
    }
    this.prevCards = cur;
    this.curCards = prev;
  }

  /** "Taglia un cristallo per iniziare": light text just above the geode rim, slow 3 s fade in/out. */
  private drawFooterHint(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, nowMs } = scene;
    const pulse = this.motion > 0 ? 0.5 - 0.5 * Math.cos((nowMs * 0.001 * Math.PI) / 3) : 1;
    const a = 0.75 * pulse;
    if (a <= 0.01) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `500 15px ${FONT_UI}`;
    ctx.fillStyle = `rgba(228, 216, 255, ${a})`;
    ctx.shadowColor = `rgba(155, 124, 255, ${0.6 * a})`;
    ctx.shadowBlur = 8;
    drawTrackedText(ctx, 'Taglia un cristallo per iniziare', width * 0.5, height * 0.872, 0.6);
    ctx.restore();
  }

  /** Lay out, sync and step the floating HUD fragments. Runs every frame, in every phase. */
  private updateGeodeHud(scene: RenderScene): void {
    const { width, height, nowMs } = scene;
    const ui = this.uiScale(width, height);
    const dpr = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const key = `${width}x${height}@${dpr}`;
    if (key !== this.hudLayoutKey) {
      this.hudLayoutKey = key;
      this.livesRock.layout(width, height, ui);
      this.scoreStone.layout(width, height, ui);
      this.pausePebble.layout(width, height, ui);
    }
    const dt = this.hudLastMs < 0 ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.hudLastMs) * 0.001));
    this.hudLastMs = nowMs;
    this.livesRock.sync(scene);
    this.scoreStone.sync(scene, this.motes, this.ledger);
    this.livesRock.update(dt);
    this.scoreStone.update(dt);
    this.pausePebble.visible = scene.hud.phase === 'playing';
    this.pausePebble.update(dt);
  }

  private drawGeodeHud(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { hud, nowMs, controller: ctrl } = scene;
    const t = nowMs * 0.001;
    const hasPtr = ctrl.connected || ctrl.source === 'mouse';
    const parX = hasPtr ? (ctrl.x - 0.5) * 2 : 0;
    const parY = hasPtr ? (ctrl.y - 0.5) * 2 : 0;
    const shake: Pose = { x: scene.shakeX * 0.5, y: scene.shakeY * 0.5, rotDeg: 0 };
    const m = this.motion;
    this.livesRock.draw(ctx, t, parX, parY, m, shake);
    this.scoreStone.draw(ctx, t, parX, parY, m, shake);
    this.pausePebble.draw(ctx, t, parX, parY, m, shake);
    if (hud.phase === 'playing' || hud.phase === 'paused') {
      ctx.save();
      if (hud.phase === 'paused') {
        ctx.translate(scene.shakeX, scene.shakeY);
        this.clipOutCards(ctx, scene);
        ctx.translate(-scene.shakeX, -scene.shakeY);
      }
      ctx.translate(shake.x, shake.y);
      this.motes.draw(ctx, this.uiScale(scene.width, scene.height));
      ctx.restore();
    }
  }

  private drawCanvasHud(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, hud } = scene;
    this.updateGeodeHud(scene);
    const s = this.uiScale(width, height);

    if (hud.phase === 'menu') {
      this.drawFooterHint(ctx, scene);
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

    this.drawGeodeHud(ctx, scene);
  }
}
