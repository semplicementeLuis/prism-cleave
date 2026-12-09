import type { ControllerState } from '../../input/controllerPipeline.js';
import { rgba, shadeHex } from '../../ui/gemMath.js';
import { drawCutGem } from '../../ui/gemCanvas.js';
import { motionScale, type Pose } from '../../world/floatBody.js';
import { CardFades, drawGeodeCard, GeodeCardSprites } from '../../world/geodeCard.js';
import { deviceRatio, fillTracked as drawTrackedText, fontsEpoch, FONT_SERIF, FONT_UI, measureTracked, uiScale } from '../../world/rockSprite.js';
import { KEY_LIGHT } from '../../world/palette.js';
import { GeodeSky } from '../../world/sky.js';
import { TitleSlab } from '../../world/titleSlab.js';
import { LightMotes } from './hud/lightMotes.js';
import { BLADE_CORE, BLADE_GLOW, EMPTY_TRAIL_TINT, stepTrailTint, strokeLiveFrom, trailTintAt, type TrailTintState } from './trailTint.js';
import { LivesRock } from './hud/livesRock.js';
import { AudioPebble } from './hud/audioPebble.js';
import { PausePebble } from './hud/pausePebble.js';
import { ScoreLedger } from './hud/scoreLedger.js';
import { ScoreStone } from './hud/scoreStone.js';
import {
  computeMenuLayout,
  FOOTER_FONT_PX,
  FOOTER_GLOW_PX,
  FOOTER_MAX_W,
  FOOTER_Y_FRAC,
  labHintMaxW,
  labInfoPx,
  type MenuLayout,
} from './layout.js';
import { livesRockBox } from './hud/livesRock.js';
import {
  menuCardFootprint,
  menuCardRect,
  type ActivePowerState,
  type BonusBanner,
  type CrystalShard,
  type FloatingText,
  type FruitEntity,
  type GameHudSnapshot,
  type GeodeEntity,
  type GeodeFocusSnapshot,
  type JuiceParticle,
  type LabTarget,
  type ShatterRing,
  type ShellPlateShard,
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
  /** Optional active closed/cracked 3D geodes (Phase 3+). */
  geodes?: GeodeEntity[];
  /** Optional exploding basalt shell plates from cracked geodes (Phase 3+). */
  shellPlates?: ShellPlateShard[];
  /** Optional target hex color for the bottom geode accent light (default 0x7b5cff). */
  accentLightColor?: number;
  /** Active Focus Mode state (geode_frenzy / geode_swarm). */
  focus?: GeodeFocusSnapshot | null;
  /** Active Relic Power-Up HUD state (geode_relic). */
  activePower?: ActivePowerState | null;
  /** High-visibility geode bonus announcement banner. */
  banner?: BonusBanner | null;
  /** True when Lama Prismatica wide-blade trail is active. */
  wideBladeActive?: boolean;
}

/** Sensor Lab (spec §4.10): white gem = filtered pointer, ruby gem = raw sensor. */
const LAB_FILTERED = '#ffffff';
const LAB_RAW = '#ff3d6e';
const LAB_GRID = 'rgba(223, 232, 255, 0.06)';
/** Reticle (spec §4.5): a small crystal cross in the key light's cold white. */
const RETICLE_TICK = rgba(KEY_LIGHT, 0.85);
const RETICLE_GLOW = rgba(KEY_LIGHT, 0.22);
const RETICLE_HALO = rgba(KEY_LIGHT, 0.28);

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
  /** Top-left audio pebble: HostPage pushes muted / mouseMode into it and hit-tests it. */
  readonly audioPebble = new AudioPebble();
  /** 0..1 circular dwell-to-click progress shown around the cursor in automatic mode. */
  dwellProgress = 0;
  private readonly livesRock = new LivesRock(this.motion);
  private readonly scoreStone = new ScoreStone(this.motion);
  private readonly motes = new LightMotes();
  private readonly ledger = new ScoreLedger();
  private hudLastMs = -1;
  /** Fruit colour of the current blade stroke (decorative; read from the frame's slice events). */
  private trailTint: TrailTintState = EMPTY_TRAIL_TINT;
  private menuLayoutCache: { w: number; h: number; L: MenuLayout } | null = null;

  // Menu world: title slab, half-geode cards and the fade of the cards that left
  private readonly title = new TitleSlab();
  private readonly cardSprites = new GeodeCardSprites();
  private readonly fades = new CardFades(this.motion);
  /** Cards seen last frame (refs; a removed entity is never mutated again). */
  private prevCards = new Map<number, FruitEntity>();
  private curCards = new Map<number, FruitEntity>();
  private bgLastMs = -1;
  private focusAlpha = 0;
  private footerCache: { key: string; canvas: HTMLCanvasElement; w: number; h: number } | null = null;
  private pauseSkyCanvas: HTMLCanvasElement | null = null;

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
    this.sky.resize(width, height, deviceRatio(), nowMs);
    if (hud.phase === 'paused' && typeof document !== 'undefined') {
      const scale = 0.25;
      const bw = Math.max(80, Math.ceil(width * scale));
      const bh = Math.max(60, Math.ceil(height * scale));
      if (!this.pauseSkyCanvas) {
        this.pauseSkyCanvas = document.createElement('canvas');
      }
      if (this.pauseSkyCanvas.width !== bw || this.pauseSkyCanvas.height !== bh) {
        this.pauseSkyCanvas.width = bw;
        this.pauseSkyCanvas.height = bh;
      }
      const pctx = this.pauseSkyCanvas.getContext('2d');
      if (pctx) {
        pctx.save();
        pctx.setTransform(scale, 0, 0, scale, 0, 0);
        pctx.clearRect(0, 0, width, height);
        this.sky.draw(pctx, t, parX, parY, this.motion, calm);
        pctx.restore();

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.filter = 'blur(3px)';
        ctx.drawImage(this.pauseSkyCanvas, -12, -12, width + 24, height + 24);
        ctx.filter = 'none';
        ctx.restore();
      } else {
        this.sky.draw(ctx, t, parX, parY, this.motion, calm);
      }
    } else {
      this.sky.draw(ctx, t, parX, parY, this.motion, calm);
    }

    const dt = this.bgLastMs < 0 ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.bgLastMs) * 0.001));
    this.bgLastMs = nowMs;
    const focusTarget = hud.phase === 'playing' && scene.focus ? 1 : 0;
    const fadeStep = dt > 0 ? Math.min(1, dt * 7) : 1;
    this.focusAlpha += (focusTarget - this.focusAlpha) * fadeStep;

    // time stops: the world darkens behind the frozen fruit
    if (hud.phase === 'paused' || hud.phase === 'gameover') {
      ctx.fillStyle = hud.phase === 'paused' ? 'rgba(2, 4, 10, 0.45)' : 'rgba(2, 4, 10, 0.28)';
      ctx.fillRect(-30, -30, width + 60, height + 60);
    }

    // Closed geode aura / clean uniform Focus Mode dim / Active Power perimeter aura
    if (hud.phase === 'playing') {
      if (this.focusAlpha > 0.005) {
        ctx.fillStyle = `rgba(4, 3, 10, ${(0.5 * this.focusAlpha).toFixed(3)})`;
        ctx.fillRect(-30, -30, width + 60, height + 60);
      }
      if (!scene.focus) {
        for (const g of scene.geodes ?? []) {
          const halo = ctx.createRadialGradient(g.x, g.y, g.radius * 0.25, g.x, g.y, g.radius * 2.0);
          halo.addColorStop(0, rgba(g.color, 0.2));
          halo.addColorStop(1, rgba(g.color, 0));
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(g.x, g.y, g.radius * 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (scene.activePower) {
          this.drawPowerEdgeAura(ctx, width, height, scene.activePower.color, t);
        }
      }
    }

    if (hud.phase === 'menu') {
      const L = this.menuLayout(width, height);
      // re-bakes only on size / dpr / web-font change, debounced while a resize drag goes on
      this.title.layout(width, height, nowMs, L.titleVw, L.titleMid);
      this.title.draw(ctx, t, dt, parX, parY, this.motion);
    }

    const view = { parX, parY, motion: this.motion, viewportW: width };
    for (const entity of scene.entities) {
      if (entity.menuAction) drawGeodeCard(ctx, entity, nowMs, this.cardSprites, view);
    }
    this.syncCardFades(scene);
    this.fades.step(dt);
    if (this.fades.active) {
      this.fades.draw(ctx, this.cardSprites);
    }
    // scene.frozenEntities (paused fruit) are 3D-only: renderer3d draws them static; no 2D layer.

    if (hud.phase === 'lab') {
      this.drawLabGrid(ctx, width, height);
      for (const target of scene.labTargets) this.drawLabTarget(ctx, target);
    }

    ctx.restore();
  }

  /**
   * Layer 1 under the QR landing (spec §4.9): the same calm geode sky and the same title slab as
   * the menu, at the menu's own title box, so landing → menu is one world and the title never jumps.
   * No engine, no pointer: nothing here reads or moves the reticle or the hitboxes.
   */
  renderLanding(ctx: CanvasRenderingContext2D, width: number, height: number, nowMs: number): void {
    const t = nowMs * 0.001;
    this.sky.resize(width, height, deviceRatio(), nowMs);
    this.sky.draw(ctx, t, 0, 0, this.motion, true);
    const dt = this.bgLastMs < 0 ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.bgLastMs) * 0.001));
    this.bgLastMs = nowMs;
    const L = this.menuLayout(width, height);
    this.title.layout(width, height, nowMs, L.titleVw, L.titleMid);
    this.title.draw(ctx, t, dt, 0, 0, this.motion);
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
      const baseLw = 1.5 + ratio * 4;
      // soft halo without shadowBlur
      ctx.globalAlpha = ratio * 0.24;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = baseLw + 10;
      octagon(ctx, 0, 0, ring.radius);
      ctx.stroke();
      ctx.globalAlpha = ratio * 0.85;
      ctx.lineWidth = baseLw;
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
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const rad = i % 2 === 0 ? r * 1.7 : r * 0.38;
          const a = (i / 8) * Math.PI * 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha *= 0.28;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2);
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
      ctx.globalAlpha = ratio * 0.22;
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 12 + ratio * 14;
      ctx.beginPath();
      ctx.moveTo(f.ax, f.ay);
      ctx.lineTo(f.bx, f.by);
      ctx.stroke();
      ctx.globalAlpha = ratio * 0.6;
      ctx.strokeStyle = '#c4b5fd';
      ctx.lineWidth = 4 + ratio * 7;
      ctx.beginPath();
      ctx.moveTo(f.ax - 2, f.ay + 2);
      ctx.lineTo(f.bx - 2, f.by + 2);
      ctx.stroke();
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 3 + ratio * 6;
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
      const alpha = Math.min(1, ratio * 1.6);
      ctx.save();
      ctx.translate(ft.x, ft.y);
      ctx.scale(scale, scale);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      // free text in space is made of light: soft halo + tight dark obsidian contour for crisp legibility
      const hex = ft.color.startsWith('#') ? ft.color : KEY_LIGHT;
      ctx.font = `700 ${ft.size}px ${FONT_SERIF}`;
      ctx.globalAlpha = alpha * 0.3;
      ctx.strokeStyle = hex;
      ctx.lineWidth = ft.size * 0.22;
      ctx.strokeText(ft.text, 0, 0);
      ctx.globalAlpha = alpha * 0.72;
      ctx.strokeStyle = '#06040e';
      ctx.lineWidth = ft.size * 0.14;
      ctx.strokeText(ft.text, 0, 0);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = shadeHex(hex, 0.45);
      ctx.fillText(ft.text, 0, 0);
      ctx.globalAlpha = alpha * 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ft.text, 0, 0);
      if (ft.subtext) {
        const subSize = Math.round(ft.size * 0.36);
        const sy = ft.size * 0.86;
        ctx.font = `700 ${subSize}px ${FONT_UI}`;
        ctx.globalAlpha = alpha * 0.28;
        ctx.strokeStyle = hex;
        ctx.lineWidth = subSize * 0.26;
        ctx.strokeText(ft.subtext, 0, sy);
        ctx.globalAlpha = alpha * 0.72;
        ctx.strokeStyle = '#06040e';
        ctx.lineWidth = subSize * 0.18;
        ctx.strokeText(ft.subtext, 0, sy);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#f4f0ff';
        ctx.fillText(ft.subtext, 0, sy);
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

    if (scene.focus && scene.hud.phase === 'playing') {
      this.drawFocusOverlay(ctx, scene.focus, width, height);
    }

    ctx.restore();

    this.trailTint = stepTrailTint(this.trailTint, strokeLiveFrom(scene.trail, scene.controller.isSlashing), scene.events, nowMs);
    this.drawCanvasHud(ctx, scene);
  }

  /** Renders the blade trail and cursor reticle on the top-most cursor canvas (above DOM modals). */
  renderCursor(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { width, height, nowMs } = scene;
    ctx.clearRect(0, 0, width, height);
    this.drawBladeTrail(ctx, scene.trail, nowMs, Boolean(scene.wideBladeActive));
    this.drawPointerReticle(ctx, scene.controller, width, height, scene.showLabOverlay || scene.hud.phase === 'lab');
  }

  /* ---------------- blade + reticle ---------------- */

  private drawBladeTrail(ctx: CanvasRenderingContext2D, trail: TrailPoint[], nowMs: number, wideBlade = false): void {
    if (trail.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const widthMult = wideBlade ? 1.48 : 1.0;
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
        const width = (2.2 + Math.min(10, curr.speed * 1.5)) * life * (0.32 + 0.68 * t) * widthMult;
        const sx = i === startIdx + 1 ? prev.x : (prev.x + curr.x) * 0.5;
        const sy = i === startIdx + 1 ? prev.y : (prev.y + curr.y) * 0.5;
        const next = i < endIdx ? trail[i + 1] : null;
        const ex = next ? (curr.x + next.x) * 0.5 : curr.x;
        const ey = next ? (curr.y + next.y) * 0.5 : curr.y;

        // one path, stroked from the widest glow in to the core (no shadowBlur)
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        if (next) ctx.quadraticCurveTo(curr.x, curr.y, ex, ey);
        else ctx.lineTo(ex, ey);
        // cold starlight until this stroke cuts a fruit, then the rest takes the fruit's colour
        const tint = trailTintAt(this.trailTint, curr.timeMs);
        const glow = tint ? rgba(tint, 0.9) : wideBlade ? 'rgba(125, 211, 252, 0.92)' : BLADE_GLOW;
        ctx.strokeStyle = glow;
        ctx.globalAlpha = life * (wideBlade ? 0.22 : 0.16);
        ctx.lineWidth = width * 3;
        ctx.stroke();
        ctx.globalAlpha = life * 0.36;
        ctx.lineWidth = width * 1.7;
        ctx.stroke();
        ctx.globalAlpha = life * 0.95;
        ctx.strokeStyle = tint ? shadeHex(tint, 0.55) : wideBlade ? '#bae6fd' : BLADE_CORE;
        ctx.lineWidth = Math.max(1.2, width * 0.8);
        ctx.stroke();
        ctx.globalAlpha = life;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(0.8, width * 0.32);
        ctx.stroke();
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
    ctx.restore();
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
      // the pink rhombus: the raw sensor, a small cut ruby (spec §4.10)
      drawCutGem(ctx, ctrl.rawX * width, ctrl.rawY * height, 7, LAB_RAW, { sides: 4, alpha: 0.85 });
    }

    ctx.save();
    ctx.translate(x, y);
    if (ctrl.isSlashing) {
      ctx.fillStyle = RETICLE_HALO;
      drawDiamond(ctx, 0, 0, 12.5, 12.5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      drawDiamond(ctx, 0, 0, 6.5, 6.5);
      ctx.fill();
    } else {
      const armed = ctrl.holdMode && !ctrl.touchDown;
      const col = armed ? 'rgba(255, 201, 92, 0.85)' : RETICLE_TICK;
      // four facet ticks (single path, soft halo + crisp stroke)
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const c = Math.cos(a), s = Math.sin(a);
        const tx = (px: number, py: number) => px * c - py * s;
        const ty = (px: number, py: number) => px * s + py * c;
        ctx.moveTo(tx(0, -14), ty(0, -14));
        ctx.lineTo(tx(4, -10), ty(4, -10));
        ctx.moveTo(tx(0, -14), ty(0, -14));
        ctx.lineTo(tx(-4, -10), ty(-4, -10));
      }
      ctx.strokeStyle = RETICLE_GLOW;
      ctx.lineWidth = 4.2;
      ctx.stroke();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      drawDiamond(ctx, 0, 0, 2.6, 2.6);
      ctx.fill();

      if (this.dwellProgress > 0) {
        const p = Math.min(1, Math.max(0, this.dwellProgress));
        const r = 20;
        const start = -Math.PI / 2;
        const end = start + Math.PI * 2 * p;

        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(224, 216, 255, 0.22)';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, r, start, end);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(110, 231, 255, 0.28)';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(110, 231, 255, 0.95)';
        ctx.lineWidth = 2.8;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /* ---------------- lab ---------------- */

  /** A faint starlight weave (spec §4.10): plain hairlines, centred, no cyan, no motion. */
  private drawLabGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const step = Math.max(48, Math.min(width, height) / 8);
    const cx = width * 0.5, cy = height * 0.5;
    ctx.save();
    ctx.strokeStyle = LAB_GRID;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = cx - Math.ceil(cx / step) * step; x <= width; x += step) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    for (let y = cy - Math.ceil(cy / step) * step; y <= height; y += step) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** A lab target is a still white cut gem (an instrument: no float, no spin, no pulse). */
  private drawLabTarget(ctx: CanvasRenderingContext2D, target: LabTarget): void {
    drawCutGem(ctx, target.x, target.y, target.radius * 0.7, LAB_FILTERED);
  }

  /* ---------------- HUD ---------------- */

  private uiScale(width: number, height: number): number {
    return uiScale(width, height);
  }

  /** The engine's menu layout (same pure function), cached per viewport size. */
  private menuLayout(width: number, height: number): MenuLayout {
    const c = this.menuLayoutCache;
    if (c && c.w === width && c.h === height) return c.L;
    const L = computeMenuLayout(width, height);
    this.menuLayoutCache = { w: width, h: height, L };
    return L;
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

  /** Cards that vanished since last frame fade out cleanly (only the 3D fruit slices/shatters; ruling R18). */
  private syncCardFades(scene: RenderScene): void {
    const prev = this.prevCards;
    const cur = this.curCards;
    cur.clear();
    for (const e of scene.entities) if (e.menuAction) cur.set(e.id, e);
    for (const [id, e] of prev) {
      if (cur.has(id)) continue;
      this.fades.fade(e);
    }
    this.prevCards = cur;
    this.curCards = prev;
  }

  /** Glowing footer hint just above the geode rim: baked once per label/dpr, blitted with pulsing alpha. */
  private drawFooterHint(ctx: CanvasRenderingContext2D, scene: RenderScene, label: string, maxW = Infinity): void {
    const { width, height, nowMs } = scene;
    const pulse = this.motion > 0 ? 0.5 - 0.5 * Math.cos((nowMs * 0.001 * Math.PI) / 3) : 1;
    const a = 0.75 * pulse;
    if (a <= 0.01) return;
    const dpr = deviceRatio();
    const key = `${label}|${dpr}|${fontsEpoch()}`;
    if (!this.footerCache || this.footerCache.key !== key) {
      const pad = 16;
      const tmp = document.createElement('canvas');
      const tg = tmp.getContext('2d');
      let tw = 280;
      if (tg) {
        tg.font = `500 ${FOOTER_FONT_PX}px ${FONT_UI}`;
        tw = measureTracked(tg, label, 0.6);
      }
      const w = Math.ceil(tw + pad * 2);
      const h = 44;
      tmp.width = Math.max(1, Math.ceil(w * dpr));
      tmp.height = Math.max(1, Math.ceil(h * dpr));
      const g = tmp.getContext('2d');
      if (g) {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.textAlign = 'center';
        g.textBaseline = 'alphabetic';
        g.font = `500 ${FOOTER_FONT_PX}px ${FONT_UI}`;
        g.fillStyle = 'rgb(228, 216, 255)';
        g.shadowColor = 'rgba(155, 124, 255, 0.6)';
        g.shadowBlur = FOOTER_GLOW_PX;
        drawTrackedText(g, label, w * 0.5, h * 0.66, 0.6);
      }
      this.footerCache = { key, canvas: tmp, w, h };
    }
    const c = this.footerCache;
    ctx.save();
    ctx.globalAlpha *= a;
    // never wider than the layout reserved (scaled about the baseline if a font renders wider)
    const k = Math.min(1, maxW / c.w);
    const dw = c.w * k, dh = c.h * k;
    ctx.drawImage(c.canvas, width * 0.5 - dw * 0.5, height * FOOTER_Y_FRAC - dh * 0.66, dw, dh);
    ctx.restore();
  }

  /** Lay out, sync and step the floating HUD fragments. Runs every frame, in every phase. */
  private updateGeodeHud(scene: RenderScene): void {
    const { width, height, nowMs } = scene;
    const ui = this.uiScale(width, height);
    // positions follow the viewport at once; sprite re-bakes wait until the size has settled
    // (cheap arithmetic per frame, a bake only after 150 ms at a new size)
    this.livesRock.layout(width, height, ui, nowMs);
    this.scoreStone.layout(width, height, ui, nowMs);
    this.pausePebble.layout(width, height, ui, nowMs);
    this.audioPebble.layout(width, height, ui, scene.hud.phase, nowMs);
    const dt = this.hudLastMs < 0 ? 0 : Math.max(0, Math.min(0.1, (nowMs - this.hudLastMs) * 0.001));
    this.hudLastMs = nowMs;
    this.livesRock.sync(scene);
    this.scoreStone.sync(scene, this.motes, this.ledger);
    this.livesRock.update(dt);
    this.scoreStone.update(dt);
    this.pausePebble.visible = true;
    this.pausePebble.mode = scene.hud.phase === 'playing' ? 'pause' : 'settings';
    this.pausePebble.update(dt);
    this.audioPebble.update(dt);
  }

  private drawGeodeHud(ctx: CanvasRenderingContext2D, scene: RenderScene): void {
    const { hud, nowMs, controller: ctrl } = scene;
    const t = nowMs * 0.001;
    const hasPtr = ctrl.connected || ctrl.source === 'mouse';
    const parX = hasPtr ? (ctrl.x - 0.5) * 2 : 0;
    const parY = hasPtr ? (ctrl.y - 0.5) * 2 : 0;
    const shake: Pose = { x: scene.shakeX * 0.5, y: scene.shakeY * 0.5, rotDeg: 0 };
    const m = this.motion;
    const focusDim = 1 - 0.65 * this.focusAlpha;
    ctx.save();
    ctx.globalAlpha *= focusDim;
    this.livesRock.draw(ctx, t, parX, parY, m, shake);
    this.scoreStone.draw(ctx, t, parX, parY, m, shake);
    this.pausePebble.draw(ctx, t, parX, parY, m, shake);
    this.audioPebble.draw(ctx, t, parX, parY, m, shake);
    if (scene.activePower && (hud.phase === 'playing' || hud.phase === 'paused') && !scene.focus) {
      this.drawActivePowerChip(ctx, scene, scene.activePower, t, shake);
    }
    ctx.restore();
    if (scene.banner && hud.phase === 'playing' && !scene.focus) {
      this.drawBonusBanner(ctx, scene, scene.banner);
    }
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
      this.drawFooterHint(ctx, scene, 'Taglia un cristallo per iniziare', FOOTER_MAX_W);
      const t = scene.nowMs * 0.001;
      const ctrl = scene.controller;
      const hasPtr = ctrl.connected || ctrl.source === 'mouse';
      const parX = hasPtr ? (ctrl.x - 0.5) * 2 : 0;
      const parY = hasPtr ? (ctrl.y - 0.5) * 2 : 0;
      const cornerShake = { x: scene.shakeX * 0.5, y: scene.shakeY * 0.5, rotDeg: 0 };
      this.pausePebble.draw(ctx, t, parX, parY, this.motion, cornerShake);
      this.audioPebble.draw(ctx, t, parX, parY, this.motion, cornerShake);
      return;
    }

    if (hud.phase === 'lab') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${Math.round(26 * s)}px ${FONT_SERIF}`;
      ctx.fillStyle = KEY_LIGHT;
      drawTrackedText(ctx, 'SENSOR LAB', width * 0.5, 64 * s, 5 * s);
      ctx.font = `700 ${labInfoPx(s)}px ${FONT_UI}`;
      ctx.fillStyle = rgba(KEY_LIGHT, 0.78);
      drawTrackedText(ctx, `BERSAGLI COLPITI  ${hud.labHits}`, width * 0.5, 98 * s, 3 * s);
      ctx.restore();
      this.drawFooterHint(ctx, scene, 'Rombo bianco: filtro 1€  ·  Rombo rosa: sensore grezzo  ·  Taglia la gemma per calibrare', labHintMaxW(width));
      const t = scene.nowMs * 0.001;
      const ctrl = scene.controller;
      const hasPtr = ctrl.connected || ctrl.source === 'mouse';
      const parX = hasPtr ? (ctrl.x - 0.5) * 2 : 0;
      const parY = hasPtr ? (ctrl.y - 0.5) * 2 : 0;
      const cornerShake = { x: scene.shakeX * 0.5, y: scene.shakeY * 0.5, rotDeg: 0 };
      this.pausePebble.draw(ctx, t, parX, parY, this.motion, cornerShake);
      this.audioPebble.draw(ctx, t, parX, parY, this.motion, cornerShake);
      return;
    }

    this.drawGeodeHud(ctx, scene);
  }

  private drawPowerEdgeAura(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    color: string,
    tSec: number,
  ): void {
    const pulse = 0.11 + 0.04 * Math.sin(tSec * 3.6);
    const edgeH = Math.round(height * 0.16);
    const edgeW = Math.round(width * 0.12);

    const topG = ctx.createLinearGradient(0, 0, 0, edgeH);
    topG.addColorStop(0, rgba(color, pulse));
    topG.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = topG;
    ctx.fillRect(0, 0, width, edgeH);

    const botG = ctx.createLinearGradient(0, height, 0, height - edgeH);
    botG.addColorStop(0, rgba(color, pulse * 1.15));
    botG.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = botG;
    ctx.fillRect(0, height - edgeH, width, edgeH);

    const leftG = ctx.createLinearGradient(0, 0, edgeW, 0);
    leftG.addColorStop(0, rgba(color, pulse * 0.75));
    leftG.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = leftG;
    ctx.fillRect(0, 0, edgeW, height);

    const rightG = ctx.createLinearGradient(width, 0, width - edgeW, 0);
    rightG.addColorStop(0, rgba(color, pulse * 0.75));
    rightG.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = rightG;
    ctx.fillRect(width - edgeW, 0, edgeW, height);
  }

  private drawFocusOverlay(
    ctx: CanvasRenderingContext2D,
    focus: NonNullable<RenderScene['focus']>,
    width: number,
    height: number,
  ): void {
    const s = this.uiScale(width, height);
    const alpha = Math.max(0.15, this.focusAlpha);
    const ringR = Math.max(focus.radius * 1.65, 84 * s);
    const frac = Math.max(0, Math.min(1, focus.remainingSec / Math.max(0.01, focus.durationSec)));
    const start = -Math.PI / 2;
    const end = start + Math.PI * 2 * frac;

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Hairline timer track + clean draining arc
    ctx.beginPath();
    ctx.arc(focus.x, focus.y, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.5 * s;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(focus.x, focus.y, ringR, start, end);
    ctx.lineCap = 'round';
    ctx.strokeStyle = focus.color;
    ctx.lineWidth = 3 * s;
    ctx.stroke();

    // Minimalist hit counter above ring
    const counterY = Math.max(82 * s, focus.y - ringR - 28 * s);
    const popScale = 1 + focus.hitPop * 0.16;
    ctx.save();
    ctx.translate(focus.x, counterY);
    ctx.scale(popScale, popScale);
    ctx.font = `700 ${Math.round(38 * s)}px ${FONT_SERIF}`;
    ctx.strokeStyle = focus.color;
    ctx.lineWidth = 5 * s;
    ctx.globalAlpha *= 0.28;
    ctx.strokeText(`×${focus.hits}`, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`×${focus.hits}`, 0, 0);
    ctx.restore();

    if (focus.kind === 'geode_swarm') {
      const badgeY = Math.min(height - 40 * s, focus.y + ringR + 24 * s);
      ctx.font = `700 ${Math.round(13 * s)}px ${FONT_UI}`;
      ctx.fillStyle = shadeHex(focus.color, 0.45);
      drawTrackedText(ctx, `+${focus.swarmCount} FRUTTI`, focus.x, badgeY, 1.4 * s);
    }

    ctx.restore();
  }

  private drawActivePowerChip(
    ctx: CanvasRenderingContext2D,
    scene: RenderScene,
    power: NonNullable<RenderScene['activePower']>,
    tSec: number,
    shake: Pose,
  ): void {
    const s = this.uiScale(scene.width, scene.height);
    const box = livesRockBox(scene.width, s);
    const chipW = Math.max(185 * s, Math.min(250 * s, box.w * 0.72));
    const chipH = 38 * s;
    const cx = scene.width * 0.5 + shake.x;
    const cy = box.y + box.h + 10 * s + chipH * 0.5 + shake.y;

    const frac = Math.max(0, Math.min(1, power.remainingSec / Math.max(0.1, power.durationSec)));
    const pulse = power.remainingSec <= 2 ? 0.65 + 0.35 * Math.sin(tSec * 12) : 1;

    ctx.save();
    ctx.globalAlpha *= pulse;
    const x0 = cx - chipW * 0.5;
    const y0 = cy - chipH * 0.5;
    const r = chipH * 0.5;

    ctx.beginPath();
    ctx.roundRect(x0, y0, chipW, chipH, r);
    ctx.fillStyle = 'rgba(20, 17, 28, 0.86)';
    ctx.fill();
    ctx.strokeStyle = rgba(power.color, 0.65);
    ctx.lineWidth = 1.5 * s;
    ctx.stroke();

    drawCutGem(ctx, x0 + 20 * s, cy, 9 * s, power.color, { sides: 6, sparkle: 0.7 });

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(13 * s)}px ${FONT_UI}`;
    ctx.fillStyle = '#f4f0ff';
    ctx.fillText(power.hudLabel, x0 + 36 * s, cy - 4 * s);

    const barX = x0 + 36 * s;
    const barY = cy + 8 * s;
    const barW = chipW - 52 * s;
    const barH = 4 * s;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, barH * 0.5);
    ctx.fill();

    ctx.fillStyle = power.color;
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(barH, barW * frac), barH, barH * 0.5);
    ctx.fill();
    ctx.restore();
  }

  private drawBonusBanner(
    ctx: CanvasRenderingContext2D,
    scene: RenderScene,
    banner: NonNullable<RenderScene['banner']>,
  ): void {
    const { width, height } = scene;
    const s = this.uiScale(width, height);
    const box = livesRockBox(width, s);
    const cx = width * 0.5;
    const baseCy = Math.max(height * 0.25, box.y + box.h + (scene.activePower ? 108 : 64) * s);

    const elapsed = Math.max(0, banner.maxLife - banner.life);
    const remain = Math.max(0, banner.life);
    let alpha = 1;
    let offsetY = 0;
    let popScale = 1;

    if (elapsed < 0.16) {
      const p = elapsed / 0.16;
      alpha = p;
      if (this.motion > 0) {
        const easeOut = 1 - (1 - p) * (1 - p);
        offsetY = (1 - easeOut) * 10 * s;
        popScale = p < 0.65 ? 0.86 + (p / 0.65) * 0.18 : 1.04 - ((p - 0.65) / 0.35) * 0.04;
      }
    } else if (remain < 0.35) {
      const p = remain / 0.35;
      alpha = p;
      if (this.motion > 0) {
        offsetY = -(1 - p) * 8 * s;
      }
    }

    if (alpha <= 0.01) return;

    const bandW = Math.max(340 * s, Math.min(640 * s, width * 0.54));
    const bandH = 92 * s;
    const cy = baseCy + offsetY;
    const hex = banner.color.startsWith('#') ? banner.color : KEY_LIGHT;

    ctx.save();
    ctx.globalAlpha *= alpha;

    // Tapered dark obsidian contrast scrim
    const scrim = ctx.createLinearGradient(cx - bandW * 0.5, 0, cx + bandW * 0.5, 0);
    scrim.addColorStop(0, 'rgba(6, 4, 14, 0)');
    scrim.addColorStop(0.22, 'rgba(6, 4, 14, 0.84)');
    scrim.addColorStop(0.78, 'rgba(6, 4, 14, 0.84)');
    scrim.addColorStop(1, 'rgba(6, 4, 14, 0)');
    ctx.fillStyle = scrim;
    ctx.fillRect(cx - bandW * 0.5, cy - bandH * 0.5, bandW, bandH);

    // Top & bottom tapered luminous hairlines
    const lineG = ctx.createLinearGradient(cx - bandW * 0.44, 0, cx + bandW * 0.44, 0);
    lineG.addColorStop(0, rgba(hex, 0));
    lineG.addColorStop(0.3, rgba(hex, 0.72));
    lineG.addColorStop(0.5, '#ffffff');
    lineG.addColorStop(0.7, rgba(hex, 0.72));
    lineG.addColorStop(1, rgba(hex, 0));
    ctx.fillStyle = lineG;
    ctx.fillRect(cx - bandW * 0.44, cy - bandH * 0.5, bandW * 0.88, 1.5 * s);
    ctx.fillRect(cx - bandW * 0.44, cy + bandH * 0.5 - 1.5 * s, bandW * 0.88, 1.5 * s);

    ctx.translate(cx, cy);
    ctx.scale(popScale, popScale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    // Hero Headline (numbers-first)
    const headSize = Math.round(50 * s);
    const headY = -11 * s;
    ctx.font = `700 ${headSize}px ${FONT_SERIF}`;
    ctx.globalAlpha = alpha * 0.32;
    ctx.strokeStyle = hex;
    ctx.lineWidth = 10 * s;
    ctx.strokeText(banner.headline, 0, headY);
    ctx.globalAlpha = alpha * 0.92;
    ctx.strokeStyle = '#06040e';
    ctx.lineWidth = 4.5 * s;
    ctx.strokeText(banner.headline, 0, headY);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(banner.headline, 0, headY);

    // Detail sub-line with flanking cut-gem accents
    const detSize = Math.round(15 * s);
    const detY = 24 * s;
    const tracking = 2.0 * s;
    ctx.font = `700 ${detSize}px ${FONT_UI}`;
    const detW = measureTracked(ctx, banner.detail, tracking);

    ctx.globalAlpha = alpha * 0.85;
    ctx.fillStyle = '#06040e';
    drawTrackedText(ctx, banner.detail, 0, detY + 1.5 * s, tracking);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = shadeHex(hex, 0.42);
    drawTrackedText(ctx, banner.detail, 0, detY, tracking);

    const gemOffset = detW * 0.5 + 16 * s;
    drawCutGem(ctx, -gemOffset, detY, 5.5 * s, hex, { sides: 4, sparkle: 0.7 });
    drawCutGem(ctx, gemOffset, detY, 5.5 * s, hex, { sides: 4, sparkle: 0.7 });

    ctx.restore();
  }
}
