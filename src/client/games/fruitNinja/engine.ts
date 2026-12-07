import { clamp, segmentCircleIntersect } from '../../../shared/math.js';
import {
  FEEDBACK_BOMB,
  FEEDBACK_COMBO,
  FEEDBACK_GAME_START,
  FEEDBACK_MISS,
  FEEDBACK_SLICE,
  type GameCommandAction,
} from '../../../shared/protocol.js';
import type { SoundEngine } from '../../audio/soundEngine.js';
import type { ControllerState } from '../../input/controllerPipeline.js';
import type { RenderScene } from './renderer.js';
import {
  FRUIT_SPECS,
  type CrystalShard,
  type FloatingText,
  type FruitEntity,
  type GameHudSnapshot,
  type GameMode,
  type GamePhase,
  type JuiceParticle,
  type LabTarget,
  type MenuAction,
  type PacingPhase,
  type ShatterRing,
  type SlashFlash,
  type TrailPoint,
  type WorldEvent,
} from './types.js';
import { WaveDirector, type LaunchPlanItem } from './waveDirector.js';

export interface EngineCallbacks {
  onFeedback: (kind: number, intensity?: number) => void;
  onHudChange?: (hud: GameHudSnapshot) => void;
  onOpenLeaderboard?: () => void;
}

const STORAGE_BEST_CLASSIC = 'prism_cleave_best_classic';
const STORAGE_BEST_ZEN = 'prism_cleave_best_zen';
const LEGACY_BEST_CLASSIC = 'gyro_dojo_best_classic';
const LEGACY_BEST_ZEN = 'gyro_dojo_best_zen';

interface StrokeSample {
  x: number;
  y: number;
  timeMs: number;
}

interface PendingLaunch {
  spawnAtSec: number;
  item: LaunchPlanItem;
}

export interface ClassicGameOverLayout {
  docked: boolean;
  cardW: number;
  startX: number;
  stepX: number;
  dockLeft: number;
  dockWidth: number;
}

/**
 * Computes a single balanced horizontal composition for the Classic game-over
 * screen: [RIGIOCA] [MENU]  [LEADERBOARD SLAB], keeping the leaderboard close
 * to the two cards instead of pinned to the far right edge of wide screens.
 */
export function computeClassicGameOverLayout(width: number): ClassicGameOverLayout {
  if (width < 900) {
    const safeMargins = Math.max(40, width * 0.08);
    const availableW = Math.max(280, width - safeMargins);
    const gap = Math.min(32, Math.max(14, availableW * 0.03));
    const cardW = clamp((availableW - gap) / 2, 165, 250);
    const totalW = cardW * 2 + gap;
    const startX = (width - totalW) * 0.5 + cardW * 0.5;
    return {
      docked: false,
      cardW,
      startX,
      stepX: cardW + gap,
      dockLeft: 16,
      dockWidth: Math.max(280, width - 32),
    };
  }

  const dockWidth = Math.round(clamp(width * 0.255, 300, 368));
  const groupGap = Math.round(clamp(width * 0.03, 28, 46));
  const cardGap = Math.round(clamp(width * 0.022, 18, 30));
  const safeMargin = Math.max(36, width * 0.05);
  const availForCards = Math.max(340, width - safeMargin * 2 - dockWidth - groupGap);
  const cardW = Math.round(clamp((availForCards - cardGap) / 2, 165, 240));
  const cardsTotalW = cardW * 2 + cardGap;
  const groupTotalW = cardsTotalW + groupGap + dockWidth;
  const groupLeft = Math.round((width - groupTotalW) * 0.5);

  return {
    docked: true,
    cardW,
    startX: groupLeft + cardW * 0.5,
    stepX: cardW + cardGap,
    dockLeft: groupLeft + cardsTotalW + groupGap,
    dockWidth,
  };
}

export class FruitNinjaEngine {
  private sound: SoundEngine;
  private callbacks: EngineCallbacks;
  private waveDirector = new WaveDirector();

  private width = 1280;
  private height = 720;

  private phase: GamePhase = 'menu';
  private mode: GameMode = 'classic';
  private score = 0;
  private bestClassic = 0;
  private bestZen = 0;
  private lives = 3;
  private readonly maxLives = 3;
  private timeLeftSec = 60;
  private maxCombo = 0;
  private fruitsSliced = 0;
  private labHits = 0;
  private pacingPhase: PacingPhase = 'breather';

  private nextId = 1;
  private entities: FruitEntity[] = [];
  private savedPlayingEntities: FruitEntity[] = [];
  private events: WorldEvent[] = [];
  private pendingLaunches: PendingLaunch[] = [];
  private shards: CrystalShard[] = [];
  private shatterRings: ShatterRing[] = [];
  private particles: JuiceParticle[] = [];
  private texts: FloatingText[] = [];
  private flashes: SlashFlash[] = [];
  private trail: TrailPoint[] = [];
  private labTargets: LabTarget[] = [];

  private prevBladeX = 0;
  private prevBladeY = 0;
  private hasPrevBlade = false;
  private strokeSamples: StrokeSample[] = [];

  private waveTimerSec = 0.55;
  private elapsedPlaySec = 0;
  private resumeSlowMoSec = 0;

  // Combo accumulator within a single swipe window
  private comboCount = 0;
  private comboWindowEndMs = 0;
  private comboCenterX = 0;
  private comboCenterY = 0;

  // Juice / feel timers
  private hitstopUntilMs = 0;
  private shakeStrength = 0;
  private shakeX = 0;
  private shakeY = 0;
  private screenFlashAlpha = 0;
  private screenFlashColor = '#ffffff';

  constructor(sound: SoundEngine, callbacks: EngineCallbacks) {
    this.sound = sound;
    this.callbacks = callbacks;
    this.bestClassic =
      Number(localStorage.getItem(STORAGE_BEST_CLASSIC) ?? localStorage.getItem(LEGACY_BEST_CLASSIC) ?? 0) || 0;
    this.bestZen =
      Number(localStorage.getItem(STORAGE_BEST_ZEN) ?? localStorage.getItem(LEGACY_BEST_ZEN) ?? 0) || 0;
    this.setupMenu();
  }

  resize(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(240, height);
    if (this.phase === 'menu') {
      this.setupMenu();
    } else if (this.phase === 'gameover') {
      this.spawnGameOverOrbs();
    } else if (this.phase === 'paused') {
      this.spawnPauseOrbs();
    } else if (this.phase === 'lab' && this.labTargets.length === 0) {
      this.spawnLabTarget();
    }
  }

  resetBladeStroke(): void {
    this.hasPrevBlade = false;
    this.strokeSamples = [];
  }

  refreshActiveOrbs(): void {
    if (this.phase === 'menu') {
      this.setupMenu();
    } else if (this.phase === 'gameover') {
      this.spawnGameOverOrbs();
    } else if (this.phase === 'paused') {
      this.spawnPauseOrbs();
    }
  }

  getHudSnapshot(): GameHudSnapshot {
    return {
      phase: this.phase,
      mode: this.mode,
      score: this.score,
      bestClassic: this.bestClassic,
      bestZen: this.bestZen,
      lives: this.lives,
      maxLives: this.maxLives,
      timeLeftSec: this.timeLeftSec,
      maxCombo: this.maxCombo,
      fruitsSliced: this.fruitsSliced,
      labHits: this.labHits,
      pacingPhase: this.pacingPhase,
    };
  }

  private emitHud(): void {
    this.callbacks.onHudChange?.(this.getHudSnapshot());
  }

  triggerRecenterFlash(): void {
    this.screenFlashColor = '#38bdf8';
    this.screenFlashAlpha = 0.16;
    this.sound.playCalibrate();
    this.texts.push({
      x: this.width * 0.5,
      y: this.height * 0.5 - 38,
      vy: -28,
      text: 'CENTRATO',
      color: '#7dd3fc',
      size: 24,
      life: 0.7,
      maxLife: 0.7,
    });
  }

  enterMenu(): void {
    this.savedPlayingEntities = [];
    this.pendingLaunches = [];
    this.waveDirector.reset();
    this.resumeSlowMoSec = 0;
    this.setupMenu();
  }

  enterLab(): void {
    this.phase = 'lab';
    this.entities = [];
    this.savedPlayingEntities = [];
    this.pendingLaunches = [];
    this.shards = [];
    this.shatterRings = [];
    this.labTargets = [];
    this.labHits = 0;
    this.spawnLabTarget();
    const minDim = Math.min(this.width, this.height);
    this.entities.push({
      id: this.nextId++,
      kind: 'pomegranate',
      x: this.width * 0.12,
      y: this.height * 0.8,
      anchorX: this.width * 0.12,
      anchorY: this.height * 0.8,
      vx: 0,
      vy: 0,
      radius: clamp(minDim * 0.038, 22, 33),
      rotX: 0.2,
      rotY: 0,
      rotZ: 0,
      vrX: 0.45,
      vrY: 1.15,
      vrZ: 0.2,
      spawnedAtMs: performance.now(),
      enteredScreen: true,
      menuAction: 'back_menu',
      menuTitle: 'MENU',
      menuRingColor: '#f87171',
      hoverAmount: 0,
    });
    this.emitHud();
  }

  pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.savedPlayingEntities = this.entities;
    this.phase = 'paused';
    this.spawnPauseOrbs();
    this.emitHud();
  }

  resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.entities = this.savedPlayingEntities;
    this.savedPlayingEntities = [];
    this.phase = 'playing';
    this.resumeSlowMoSec = 0.4;
    this.resetBladeStroke();
    this.emitHud();
  }

  togglePause(): void {
    if (this.phase === 'playing') {
      this.pauseGame();
    } else if (this.phase === 'paused') {
      this.resumeGame();
    }
  }

  startGame(mode: GameMode): void {
    this.phase = 'playing';
    this.mode = mode;
    this.score = 0;
    this.lives = this.maxLives;
    this.timeLeftSec = 60;
    this.maxCombo = 0;
    this.fruitsSliced = 0;
    this.elapsedPlaySec = 0;
    this.waveTimerSec = 2.0;
    this.resumeSlowMoSec = 0;
    this.pacingPhase = 'breather';
    this.entities = [];
    this.savedPlayingEntities = [];
    this.pendingLaunches = [];
    this.shards = [];
    this.shatterRings = [];
    this.labTargets = [];
    this.comboCount = 0;
    this.waveDirector.reset();
    this.sound.playGameStart();
    this.callbacks.onFeedback(FEEDBACK_GAME_START, 1);
    this.emitHud();
  }

  private computeRowLayoutInRegion(
    count: number,
    regionLeft: number,
    regionWidth: number,
    maxCardW: number,
    minCardW: number,
    preferredGap: number,
  ) {
    const safeMargins = Math.max(40, regionWidth * 0.08);
    const availableW = Math.max(280, regionWidth - safeMargins);
    const gap = Math.min(preferredGap, Math.max(14, availableW * 0.03));
    const cardW = clamp((availableW - gap * (count - 1)) / count, minCardW, maxCardW);
    const totalW = cardW * count + gap * (count - 1);
    const startX = regionLeft + (regionWidth - totalW) * 0.5 + cardW * 0.5;
    const stepX = cardW + gap;
    return { cardW, startX, stepX };
  }

  private computeRowLayout(count: number, maxCardW: number, minCardW: number, preferredGap: number) {
    return this.computeRowLayoutInRegion(count, 0, this.width, maxCardW, minCardW, preferredGap);
  }

  private setupMenu(): void {
    this.phase = 'menu';
    this.entities = [];
    this.labTargets = [];
    const minDim = Math.min(this.width, this.height);
    const { cardW, startX, stepX } = this.computeRowLayout(3, 272, 184, 34);
    const r = clamp(Math.min(minDim * 0.06, cardW * 0.22), 32, 50);
    const cy = this.height * 0.475;
    const now = performance.now();

    const defs: Array<{
      kind: 'watermelon' | 'orange' | 'pomegranate';
      action: MenuAction;
      title: string;
      subtitle: string;
      badge: string;
      color: string;
      secondary?: boolean;
      rotY: number;
      vrY: number;
    }> = [
      {
        kind: 'watermelon',
        action: 'start_classic',
        title: 'CLASSICA',
        subtitle: '3 vite · Evita bombe',
        badge: this.bestClassic > 0 ? `RECORD ${this.bestClassic}` : 'ARCADE',
        color: '#34d399',
        rotY: 0.3,
        vrY: 0.85,
      },
      {
        kind: 'orange',
        action: 'start_zen',
        title: 'ZEN 60s',
        subtitle: '60s · Senza bombe',
        badge: this.bestZen > 0 ? `RECORD ${this.bestZen}` : 'RELAX',
        color: '#fb923c',
        rotY: 1.1,
        vrY: -0.92,
      },
      {
        kind: 'pomegranate',
        action: 'open_lab',
        title: 'SENSOR LAB',
        subtitle: 'Bersagli · Taratura',
        badge: 'ALLENAMENTO',
        color: '#fb7185',
        secondary: true,
        rotY: 2.0,
        vrY: 0.88,
      },
    ];

    defs.forEach((d, idx) => {
      const ax = startX + idx * stepX;
      this.entities.push({
        id: this.nextId++,
        kind: d.kind,
        x: ax,
        y: cy,
        anchorX: ax,
        anchorY: cy,
        vx: 0,
        vy: 0,
        radius: r * (d.secondary ? 0.94 : 1.0),
        rotX: 0.2,
        rotY: d.rotY,
        rotZ: idx % 2 === 0 ? -0.14 : 0.14,
        vrX: 0.28,
        vrY: d.vrY,
        vrZ: 0.14,
        spawnedAtMs: now,
        enteredScreen: true,
        menuAction: d.action,
        menuTitle: d.title,
        menuSubtitle: d.subtitle,
        menuBadge: d.badge,
        menuRingColor: d.color,
        menuIsSecondary: d.secondary,
        menuCardWidth: cardW,
        hoverAmount: 0,
      });
    });

    this.emitHud();
  }

  private spawnGameOverOrbs(): void {
    this.entities = [];
    const minDim = Math.min(this.width, this.height);
    const isClassic = this.mode === 'classic';
    const { cardW, startX, stepX } = isClassic
      ? computeClassicGameOverLayout(this.width)
      : this.computeRowLayout(2, 250, 165, 32);
    const r = clamp(Math.min(minDim * 0.056, cardW * 0.22), 30, 46);
    const cy = this.height * 0.52;
    const now = performance.now();

    const defs: Array<{
      kind: 'watermelon' | 'banana';
      action: MenuAction;
      title: string;
      subtitle: string;
      badge: string;
      color: string;
      secondary?: boolean;
      vrY: number;
    }> = [
      {
        kind: 'watermelon',
        action: 'retry',
        title: 'RIGIOCA',
        subtitle: isClassic ? 'Modalità Classica' : 'Modalità Zen',
        badge: 'NUOVA RUN',
        color: '#34d399',
        vrY: 1.0,
      },
      {
        kind: 'banana',
        action: 'back_menu',
        title: 'MENU',
        subtitle: 'Cambia modalità',
        badge: 'HOME',
        color: '#facc15',
        secondary: true,
        vrY: -1.05,
      },
    ];

    defs.forEach((d, idx) => {
      const ax = startX + idx * stepX;
      this.entities.push({
        id: this.nextId++,
        kind: d.kind,
        x: ax,
        y: cy,
        anchorX: ax,
        anchorY: cy,
        vx: 0,
        vy: 0,
        radius: r * (d.secondary ? 0.95 : 1.0),
        rotX: 0.2,
        rotY: idx * 0.7,
        rotZ: idx % 2 === 0 ? 0.1 : -0.2,
        vrX: 0.36,
        vrY: d.vrY,
        vrZ: 0.16,
        spawnedAtMs: now,
        enteredScreen: true,
        menuAction: d.action,
        menuTitle: d.title,
        menuSubtitle: d.subtitle,
        menuBadge: d.badge,
        menuRingColor: d.color,
        menuIsSecondary: d.secondary,
        menuCardWidth: cardW,
        hoverAmount: 0,
      });
    });
  }

  private spawnPauseOrbs(): void {
    this.entities = [];
    const minDim = Math.min(this.width, this.height);
    const { cardW, startX, stepX } = this.computeRowLayout(2, 250, 170, 32);
    const r = clamp(Math.min(minDim * 0.054, cardW * 0.22), 30, 44);
    const cy = this.height * 0.5;
    const now = performance.now();

    const defs: Array<{
      kind: 'watermelon' | 'banana';
      action: MenuAction;
      title: string;
      subtitle: string;
      badge: string;
      color: string;
      secondary?: boolean;
      vrY: number;
    }> = [
      {
        kind: 'watermelon',
        action: 'resume',
        title: 'RIPRENDI',
        subtitle: 'Continua partita',
        badge: 'PLAY',
        color: '#34d399',
        vrY: 0.95,
      },
      {
        kind: 'banana',
        action: 'back_menu',
        title: 'MENU',
        subtitle: 'Abbandona partita',
        badge: 'HOME',
        color: '#facc15',
        secondary: true,
        vrY: -0.95,
      },
    ];

    defs.forEach((d, idx) => {
      const ax = startX + idx * stepX;
      this.entities.push({
        id: this.nextId++,
        kind: d.kind,
        x: ax,
        y: cy,
        anchorX: ax,
        anchorY: cy,
        vx: 0,
        vy: 0,
        radius: r,
        rotX: 0.2,
        rotY: idx * 0.8,
        rotZ: idx % 2 === 0 ? 0.1 : -0.2,
        vrX: 0.34,
        vrY: d.vrY,
        vrZ: 0.16,
        spawnedAtMs: now,
        enteredScreen: true,
        menuAction: d.action,
        menuTitle: d.title,
        menuSubtitle: d.subtitle,
        menuBadge: d.badge,
        menuRingColor: d.color,
        menuIsSecondary: d.secondary,
        menuCardWidth: cardW,
        hoverAmount: 0,
      });
    });
  }

  private spawnLabTarget(): void {
    const padX = this.width * 0.18;
    const padY = this.height * 0.22;
    const x = padX + Math.random() * (this.width - padX * 2);
    const y = padY + Math.random() * (this.height - padY * 2);
    const radius = Math.min(this.width, this.height) * 0.052;
    this.labTargets = [{ id: this.nextId++, x, y, radius, spawnedAtMs: performance.now() }];
  }

  private triggerGameOver(): void {
    if (this.phase === 'gameover') return;
    this.phase = 'gameover';
    this.savedPlayingEntities = [];
    this.pendingLaunches = [];
    if (this.mode === 'classic' && this.score > this.bestClassic) {
      this.bestClassic = this.score;
      localStorage.setItem(STORAGE_BEST_CLASSIC, String(this.bestClassic));
    } else if (this.mode === 'zen' && this.score > this.bestZen) {
      this.bestZen = this.score;
      localStorage.setItem(STORAGE_BEST_ZEN, String(this.bestZen));
    }
    this.spawnGameOverOrbs();
    this.emitHud();
  }

  private materializeLaunchItem(item: LaunchPlanItem, nowMs: number): void {
    this.entities.push({
      id: this.nextId++,
      kind: item.kind,
      x: item.x,
      y: item.y,
      vx: item.vx,
      vy: item.vy,
      radius: item.radius,
      rotX: Math.random() * Math.PI * 2,
      rotY: Math.random() * Math.PI * 2,
      rotZ: Math.random() * Math.PI * 2,
      vrX: item.vrX,
      vrY: item.vrY,
      vrZ: item.vrZ,
      spawnedAtMs: nowMs,
      enteredScreen: false,
    });
  }

  private scheduleNextWave(): void {
    const softCap = this.mode === 'classic' ? 11 : 14;
    if (this.entities.length >= softCap) {
      this.waveTimerSec = 0.18;
      return;
    }

    const plan = this.waveDirector.planNextWave({
      width: this.width,
      height: this.height,
      elapsedSec: this.elapsedPlaySec,
      mode: this.mode,
    });

    if (plan.pacingPhase === 'breather' && this.entities.some((e) => e.vy < 0)) {
      this.waveTimerSec = 0.22;
      return;
    }

    if (this.pacingPhase !== plan.pacingPhase) {
      this.pacingPhase = plan.pacingPhase;
      this.emitHud();
    }

    for (const item of plan.items) {
      this.pendingLaunches.push({
        spawnAtSec: this.elapsedPlaySec + item.delaySec,
        item,
      });
    }
    this.waveTimerSec = plan.nextWaveDelaySec;
  }

  private sliceEntity(
    entity: FruitEntity,
    ux: number,
    uy: number,
    bladeSpeedPx: number,
    hitX: number,
    hitY: number,
    nowMs: number,
  ): void {
    const spec = FRUIT_SPECS[entity.kind];
    const speedFactor = clamp(bladeSpeedPx / 1650, 0.35, 2.25);

    if (entity.kind === 'bomb') {
      this.events.push({ type: 'bomb', x: entity.x, y: entity.y });
      this.sound.playBombExplode();
      this.callbacks.onFeedback(FEEDBACK_BOMB, 1);
      this.shakeStrength = 22;
      this.screenFlashColor = '#ffffff';
      this.screenFlashAlpha = 0.82;
      this.hitstopUntilMs = nowMs + 65;

      for (let i = 0; i < 36; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 160 + Math.random() * 520;
        this.particles.push({
          x: entity.x,
          y: entity.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          radius: 4 + Math.random() * 7,
          color: i % 2 === 0 ? '#ff8a3d' : '#ffd2a8',
          highlight: '#ffffff',
          particleKind: 'spark',
          life: 0.55 + Math.random() * 0.35,
          maxLife: 0.9,
        });
      }
      this.triggerGameOver();
      return;
    }

    const sliceAngle = Math.atan2(uy, ux);
    const normX = -uy;
    const normY = ux;
    const eccentricity = clamp(
      ((hitX - entity.x) * normX + (hitY - entity.y) * normY) / Math.max(1, entity.radius),
      -0.95,
      0.95,
    );

    // 28 real 3D crystal shards driven by exact cut plane, side of cut, and blade velocity
    const shardCount = 28;
    for (let i = 0; i < shardCount; i++) {
      const rFrac = Math.pow(Math.random(), 0.55) * entity.radius * 0.78;
      const pAng = Math.random() * Math.PI * 2;
      const sx = entity.x + Math.cos(pAng) * rFrac;
      const sy = entity.y + Math.sin(pAng) * rFrac;
      const sz = (Math.random() - 0.5) * entity.radius * 1.05;

      const planeDist = (sx - hitX) * normX + (sy - hitY) * normY;
      const side = planeDist >= 0 ? 1 : -1;
      const cutProximity = Math.exp(-Math.abs(planeDist) / (entity.radius * 0.45));
      const isGrazedSide = Math.abs(eccentricity) > 0.3 && Math.sign(eccentricity) === side;

      const slashDrag =
        (120 + Math.random() * 190) * speedFactor * (0.45 + 0.95 * cutProximity) * (isGrazedSide ? 1.25 : 1.0);
      const perpImpulse = (85 + Math.random() * 175) * speedFactor * (0.7 + 0.5 * cutProximity) * side;
      const radialJitter = 45 + Math.random() * 110;

      this.shards.push({
        id: this.nextId++,
        kind: entity.kind,
        variant: (i % 3) as 0 | 1 | 2,
        x: sx,
        y: sy,
        z: sz,
        vx: entity.vx * 0.72 + ux * slashDrag + normX * perpImpulse + Math.cos(pAng) * radialJitter,
        vy: entity.vy * 0.72 + uy * slashDrag + normY * perpImpulse + Math.sin(pAng) * radialJitter - 35,
        vz: (Math.random() - 0.42) * 420 * speedFactor,
        rotX: Math.random() * Math.PI * 2,
        rotY: Math.random() * Math.PI * 2,
        rotZ: Math.random() * Math.PI * 2,
        vrX: (Math.random() - 0.5) * 14 * (0.6 + speedFactor * 0.5),
        vrY: (Math.random() - 0.5) * 14 * (0.6 + speedFactor * 0.5),
        vrZ: side * (4 + Math.random() * 7) * speedFactor * (1 + Math.abs(eccentricity) * 0.9) + (Math.random() - 0.5) * 3,
        scale: entity.radius * (isGrazedSide ? 0.36 + Math.random() * 0.52 : 0.44 + Math.random() * 0.68),
        life: 0.9 + Math.random() * 0.6,
        maxLife: 1.5,
      });
    }

    // Prismatic diamond shatter ring
    this.shatterRings.push({
      x: hitX * 0.35 + entity.x * 0.65,
      y: hitY * 0.35 + entity.y * 0.65,
      radius: entity.radius * 0.4,
      maxRadius: entity.radius * (2.3 + speedFactor * 0.45),
      color: spec.crystalPrimary,
      angle: sliceAngle,
      life: 0.28,
      maxLife: 0.28,
    });

    // Directional prismatic sparks & shard dust emitted from impact line along blade vector
    for (let i = 0; i < 22; i++) {
      const coneSpread = (Math.random() - 0.5) * (i < 14 ? 0.95 : Math.PI * 2);
      const a = sliceAngle + coneSpread;
      const spd = (120 + Math.random() * 340) * (0.65 + speedFactor * 0.55);
      this.particles.push({
        x: hitX + (Math.random() - 0.5) * entity.radius * 0.45,
        y: hitY + (Math.random() - 0.5) * entity.radius * 0.45,
        vx: entity.vx * 0.35 + Math.cos(a) * spd + ux * 90 * speedFactor,
        vy: entity.vy * 0.35 + Math.sin(a) * spd + uy * 90 * speedFactor - 30,
        radius: 2.0 + Math.random() * 4.0,
        color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? spec.crystalPrimary : spec.crystalCore,
        highlight: '#ffffff',
        particleKind: i % 4 === 0 ? 'shard_dust' : 'spark',
        life: 0.38 + Math.random() * 0.38,
        maxLife: 0.76,
      });
    }

    // Localized cleave glint strictly bounded inside the crystal sphere (never shoots ahead of cursor)
    const relX = entity.x - hitX;
    const relY = entity.y - hitY;
    const proj = relX * ux + relY * uy;
    const midX = hitX + ux * proj;
    const midY = hitY + uy * proj;
    const perpDist = Math.hypot(entity.x - midX, entity.y - midY);
    const halfChord = Math.sqrt(
      Math.max(entity.radius * entity.radius * 0.16, entity.radius * entity.radius * 0.9 - perpDist * perpDist),
    );
    this.flashes.push({
      ax: midX - ux * halfChord,
      ay: midY - uy * halfChord,
      bx: midX + ux * halfChord,
      by: midY + uy * halfChord,
      color: spec.crystalPrimary,
      life: 0.15,
      maxLife: 0.15,
    });

    // Subtle world-only shake (zero hitstop on single cuts so cursor never stutters!)
    this.shakeStrength = Math.max(this.shakeStrength, 3.5);

    const soundIntensity = clamp(0.75 + (speedFactor - 0.35) * 0.28, 0.72, 1.18);

    if (entity.menuAction) {
      this.events.push({ type: 'cardSliced', id: entity.id, x: entity.x, y: entity.y, dirX: ux, dirY: uy });
      this.sound.playSlice(0, soundIntensity);
      this.callbacks.onFeedback(FEEDBACK_SLICE, 0.9);
      this.handleMenuAction(entity.menuAction);
      return;
    }

    // Gameplay scoring + combo tracking
    this.fruitsSliced++;
    this.score += spec.points;
    this.events.push({ type: 'slice', x: entity.x, y: entity.y, color: spec.crystalPrimary, points: spec.points });
    if (nowMs <= this.comboWindowEndMs) {
      this.comboCount++;
      this.comboCenterX = (this.comboCenterX + entity.x) * 0.5;
      this.comboCenterY = (this.comboCenterY + entity.y) * 0.5;
    } else {
      this.comboCount = 1;
      this.comboWindowEndMs = nowMs + 170;
      this.comboCenterX = entity.x;
      this.comboCenterY = entity.y;
    }

    this.sound.playSlice(this.comboCount - 1, soundIntensity);
    this.callbacks.onFeedback(FEEDBACK_SLICE, Math.min(1, 0.5 + this.comboCount * 0.15));

    if (spec.points > 1) {
      this.texts.push({
        x: entity.x,
        y: entity.y - 14,
        vy: -55,
        text: `+${spec.points} MELOGRANO!`,
        color: spec.crystalPrimary,
        size: 28,
        life: 0.85,
        maxLife: 0.85,
      });
    }

    this.emitHud();
  }

  executeCommand(action: GameCommandAction): void {
    if (action === 'toggle_pause') {
      this.togglePause();
      return;
    }
    this.handleMenuAction(action);
  }

  private handleMenuAction(action: MenuAction): void {
    switch (action) {
      case 'start_classic':
        this.startGame('classic');
        break;
      case 'start_zen':
        this.startGame('zen');
        break;
      case 'open_leaderboard':
        this.callbacks.onOpenLeaderboard?.();
        break;
      case 'open_lab':
        this.enterLab();
        break;
      case 'resume':
        this.resumeGame();
        break;
      case 'retry':
        this.startGame(this.mode);
        break;
      case 'back_menu':
        this.enterMenu();
        break;
    }
  }

  private flushCombo(nowMs: number): void {
    if (this.comboCount >= 3 && nowMs > this.comboWindowEndMs) {
      const bonus = this.comboCount;
      this.score += bonus;
      this.events.push({ type: 'slice', x: this.comboCenterX, y: this.comboCenterY, color: '#e4d8ff', points: bonus });
      this.maxCombo = Math.max(this.maxCombo, this.comboCount);
      this.sound.playCombo(this.comboCount);
      this.callbacks.onFeedback(FEEDBACK_COMBO, Math.min(1, bonus / 5));
      this.hitstopUntilMs = nowMs + 18;
      this.shakeStrength = Math.max(this.shakeStrength, 7.5);

      this.texts.push({
        x: clamp(this.comboCenterX, 120, this.width - 120),
        y: clamp(this.comboCenterY - 24, 110, this.height - 110),
        vy: -48,
        text: `${bonus}x COMBO!`,
        subtext: `+${bonus} PUNTI`,
        color: '#67e8f9',
        size: 38,
        life: 1.05,
        maxLife: 1.05,
      });
      this.emitHud();
    }
    if (nowMs > this.comboWindowEndMs) {
      this.comboCount = 0;
    }
  }

  private getOrganicBladeKinematics(
    bladeX: number,
    bladeY: number,
    segDx: number,
    segDy: number,
    segLen: number,
    dtSec: number,
    nowMs: number,
  ): { ux: number; uy: number; bladeSpeedPx: number } {
    // Pick a sample from [20ms..55ms] ago for noise-free organic cut angle & speed
    let ref: StrokeSample | undefined;
    for (const s of this.strokeSamples) {
      const age = nowMs - s.timeMs;
      if (age >= 18 && age <= 55) {
        ref = s;
        break;
      }
    }
    if (!ref && this.strokeSamples.length > 0) {
      ref = this.strokeSamples[0];
    }

    if (ref) {
      const dx = bladeX - ref.x;
      const dy = bladeY - ref.y;
      const len = Math.hypot(dx, dy);
      if (len >= 3) {
        const dt = clamp((nowMs - ref.timeMs) * 0.001, 0.008, 0.08);
        return {
          ux: dx / len,
          uy: dy / len,
          bladeSpeedPx: len / dt,
        };
      }
    }

    const len = segLen || 1;
    return {
      ux: segDx / len,
      uy: segDy / len,
      bladeSpeedPx: segLen / Math.max(0.004, dtSec),
    };
  }

  update(
    rawDtSec: number,
    nowMs: number,
    controller: ControllerState,
    showLabOverlay: boolean,
    inputSuspended = false,
  ): RenderScene {
    this.events = [];
    const dtSec = clamp(rawDtSec, 0.001, 0.05);
    const bladeX = controller.x * this.width;
    const bladeY = controller.y * this.height;
    const isActivePointer = !inputSuspended && (controller.connected || controller.source === 'mouse');

    if (!inputSuspended && isActivePointer && controller.isSlashing) {
      const lastTrail = this.trail[this.trail.length - 1];
      if (!lastTrail || !lastTrail.slashing || Math.hypot(bladeX - lastTrail.x, bladeY - lastTrail.y) >= 1.5) {
        this.trail.push({
          x: bladeX,
          y: bladeY,
          timeMs: nowMs,
          slashing: true,
          speed: controller.speed,
        });
      }
      if (controller.speed > 2.2) {
        this.sound.playWhoosh(clamp((controller.speed - 1.5) / 4, 0.25, 1));
      }

      const lastSample = this.strokeSamples[this.strokeSamples.length - 1];
      if (!lastSample || Math.hypot(bladeX - lastSample.x, bladeY - lastSample.y) >= 1.5) {
        this.strokeSamples.push({ x: bladeX, y: bladeY, timeMs: nowMs });
      }
      while (this.strokeSamples.length > 2 && nowMs - this.strokeSamples[0].timeMs > 55) {
        this.strokeSamples.shift();
      }
    } else {
      if (this.trail.length > 0 && this.trail[this.trail.length - 1].slashing) {
        this.trail.push({ x: bladeX, y: bladeY, timeMs: nowMs, slashing: false, speed: 0 });
      }
      this.strokeSamples = [];
    }

    while (this.trail.length > 0 && nowMs - this.trail[0].timeMs > 175) {
      this.trail.shift();
    }

    // Swept line-circle collision ONLY on genuine user blade displacement
    if (isActivePointer && controller.isSlashing && this.hasPrevBlade) {
      const segDx = bladeX - this.prevBladeX;
      const segDy = bladeY - this.prevBladeY;
      const segLen = Math.hypot(segDx, segDy);
      const { ux, uy, bladeSpeedPx } = this.getOrganicBladeKinematics(
        bladeX,
        bladeY,
        segDx,
        segDy,
        segLen,
        dtSec,
        nowMs,
      );

      if (segLen >= 5 || (segLen >= 2.5 && bladeSpeedPx >= 240)) {
        const survivors: FruitEntity[] = [];
        let phaseTransitioned = false;
        for (const entity of this.entities) {
          if (entity.menuAction && nowMs - entity.spawnedAtMs < 650) {
            survivors.push(entity);
            continue;
          }
          const hitRadius =
            entity.kind === 'bomb'
              ? entity.radius * 0.78
              : entity.kind === 'banana'
                ? entity.radius * 0.94
                : entity.radius * 0.98;
          const res = segmentCircleIntersect(
            this.prevBladeX,
            this.prevBladeY,
            bladeX,
            bladeY,
            entity.x,
            entity.y,
            hitRadius,
          );
          if (res.hit) {
            this.sliceEntity(entity, ux, uy, bladeSpeedPx, res.hitX, res.hitY, nowMs);
            if (entity.menuAction || entity.kind === 'bomb') {
              phaseTransitioned = true;
              break;
            }
          } else {
            survivors.push(entity);
          }
        }
        if (!phaseTransitioned) {
          this.entities = survivors;
        }

        if (this.phase === 'lab') {
          for (const target of this.labTargets) {
            const res = segmentCircleIntersect(
              this.prevBladeX,
              this.prevBladeY,
              bladeX,
              bladeY,
              target.x,
              target.y,
              target.radius * 1.05,
            );
            if (res.hit) {
              this.labHits++;
              this.sound.playSlice(this.labHits % 4, 1);
              this.callbacks.onFeedback(FEEDBACK_SLICE, 0.7);
              const errPx = Math.round(Math.hypot(res.hitX - target.x, res.hitY - target.y));
              this.texts.push({
                x: target.x,
                y: target.y - 16,
                vy: -45,
                text: `HIT!`,
                subtext: `offset ${errPx}px`,
                color: '#38bdf8',
                size: 26,
                life: 0.75,
                maxLife: 0.75,
              });
              this.spawnLabTarget();
              this.emitHud();
              break;
            }
          }
        }
      }
    }

    if (isActivePointer) {
      this.prevBladeX = bladeX;
      this.prevBladeY = bladeY;
      this.hasPrevBlade = true;
    } else {
      this.hasPrevBlade = false;
    }

    const isPaused = this.phase === 'paused';
    const inHitstop = nowMs < this.hitstopUntilMs;
    let timeScale = inHitstop ? 0.12 : 1.0;
    if (!isPaused && this.resumeSlowMoSec > 0) {
      const progress = 1 - clamp(this.resumeSlowMoSec / 0.4, 0, 1);
      timeScale *= 0.25 + 0.75 * progress;
      this.resumeSlowMoSec = Math.max(0, this.resumeSlowMoSec - dtSec);
    }

    const simDt = dtSec * timeScale;
    const gravity = this.height * 1.12;

    if (this.phase === 'playing' && !inHitstop) {
      this.elapsedPlaySec += simDt;
      this.flushCombo(nowMs);

      if (this.mode === 'zen' && this.elapsedPlaySec >= 1.0) {
        const prevSec = Math.ceil(this.timeLeftSec);
        this.timeLeftSec -= simDt;
        if (Math.ceil(this.timeLeftSec) !== prevSec) this.emitHud();
        if (this.timeLeftSec <= 0) {
          this.timeLeftSec = 0;
          this.triggerGameOver();
        }
      }

      if (this.phase === 'playing') {
        // Materialize staggered pending launches
        if (this.pendingLaunches.length > 0) {
          const remainingLaunches: PendingLaunch[] = [];
          for (const pl of this.pendingLaunches) {
            if (pl.spawnAtSec <= this.elapsedPlaySec) {
              this.materializeLaunchItem(pl.item, nowMs);
            } else {
              remainingLaunches.push(pl);
            }
          }
          this.pendingLaunches = remainingLaunches;
        }

        this.waveTimerSec -= simDt;
        if (this.waveTimerSec <= 0 && this.pendingLaunches.length === 0) {
          this.scheduleNextWave();
        }
      }
    }

    // Update whole crystal fruits & menu orbs
    const remainingEntities: FruitEntity[] = [];
    let entityListReplaced = false;
    for (const e of this.entities) {
      if (e.menuAction) {
        const ax = e.anchorX ?? e.x;
        const ay = e.anchorY ?? e.y;
        const halfHoverW = (e.menuCardWidth ?? e.radius * 4.5) * 0.5;
        const inHoverZone =
          isActivePointer &&
          Math.abs(bladeX - ax) < halfHoverW &&
          bladeY > ay - e.radius * 2.1 &&
          bladeY < ay + e.radius * 3.1;
        const targetHover = inHoverZone ? 1 : 0;
        const prevHover = e.hoverAmount ?? 0;
        e.hoverAmount = prevHover + (targetHover - prevHover) * Math.min(1, dtSec * 11);

        const spinBoost = 1 + e.hoverAmount * 0.45;
        e.rotX += e.vrX * dtSec * spinBoost;
        e.rotY += e.vrY * dtSec * spinBoost;
        e.rotZ += e.vrZ * dtSec * spinBoost;
        e.y = ay + Math.sin(nowMs * 0.0022 + e.id * 1.4) * 4.5;
        remainingEntities.push(e);
        continue;
      }

      if (isPaused) {
        remainingEntities.push(e);
        continue;
      }

      e.x += e.vx * simDt;
      e.y += e.vy * simDt;
      e.vy += gravity * simDt;
      e.rotX += e.vrX * simDt;
      e.rotY += e.vrY * simDt;
      e.rotZ += e.vrZ * simDt;

      if (e.x > e.radius * 0.2 && e.x < this.width - e.radius * 0.2 && e.y < this.height - e.radius * 0.4) {
        e.enteredScreen = true;
      }

      if (e.y > this.height + e.radius * 2.2 && e.vy > 0) {
        if (this.phase === 'playing' && this.mode === 'classic' && e.kind !== 'bomb' && e.enteredScreen) {
          this.lives = Math.max(0, this.lives - 1);
          this.events.push({ type: 'lifeLost', lives: this.lives });
          this.sound.playMiss();
          this.callbacks.onFeedback(FEEDBACK_MISS, 0.7);
          this.screenFlashColor = '#ef4444';
          this.screenFlashAlpha = 0.28;
          this.texts.push({
            x: clamp(e.x, 70, this.width - 70),
            y: this.height - 64,
            vy: -35,
            text: '✕',
            color: '#f87171',
            size: 46,
            life: 0.85,
            maxLife: 0.85,
          });
          this.emitHud();
          if (this.lives <= 0) {
            this.triggerGameOver();
            entityListReplaced = true;
            break;
          }
        }
        continue;
      }

      remainingEntities.push(e);
    }
    if (!entityListReplaced) {
      this.entities = remainingEntities;
    }

    if (!isPaused) {
      // Update exploding 3D crystal shards
      const remainingShards: CrystalShard[] = [];
      for (const s of this.shards) {
        s.x += s.vx * simDt;
        s.y += s.vy * simDt;
        s.z += s.vz * simDt;
        s.vy += gravity * 0.95 * simDt;
        s.vx *= Math.pow(0.88, simDt);
        s.vz *= Math.pow(0.82, simDt);
        s.rotX += s.vrX * simDt;
        s.rotY += s.vrY * simDt;
        s.rotZ += s.vrZ * simDt;
        s.life -= simDt;
        if (s.life > 0 && s.y < this.height + 160) {
          remainingShards.push(s);
        }
      }
      this.shards = remainingShards;

      this.shatterRings = this.shatterRings.filter((r) => {
        r.life -= dtSec;
        const t = 1 - clamp(r.life / r.maxLife, 0, 1);
        r.radius = r.maxRadius * (0.15 + 0.85 * (1 - Math.pow(1 - t, 3)));
        return r.life > 0;
      });

      const remainingParticles: JuiceParticle[] = [];
      for (const p of this.particles) {
        p.x += p.vx * simDt;
        p.y += p.vy * simDt;
        p.vy += gravity * 0.45 * simDt;
        p.life -= simDt;
        if (p.life > 0) remainingParticles.push(p);
      }
      this.particles = remainingParticles;
    }

    this.flashes = this.flashes.filter((f) => {
      f.life -= dtSec;
      return f.life > 0;
    });

    this.texts = this.texts.filter((ft) => {
      ft.y += ft.vy * dtSec;
      ft.life -= dtSec;
      return ft.life > 0;
    });

    if (this.shakeStrength > 0.1) {
      this.shakeX = (Math.random() - 0.5) * 2 * this.shakeStrength;
      this.shakeY = (Math.random() - 0.5) * 2 * this.shakeStrength;
      this.shakeStrength *= Math.pow(0.015, dtSec);
    } else {
      this.shakeStrength = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    if (this.screenFlashAlpha > 0) {
      this.screenFlashAlpha = Math.max(0, this.screenFlashAlpha - dtSec * 1.6);
    }

    return {
      width: this.width,
      height: this.height,
      nowMs,
      hud: this.getHudSnapshot(),
      entities: this.entities,
      shards: this.shards,
      shatterRings: this.shatterRings,
      particles: this.particles,
      texts: this.texts,
      flashes: this.flashes,
      trail: this.trail,
      labTargets: this.labTargets,
      controller,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      screenFlashAlpha: this.screenFlashAlpha,
      screenFlashColor: this.screenFlashColor,
      showLabOverlay,
      events: this.events,
      frozenEntities: this.phase === 'paused' ? this.savedPlayingEntities : [],
    };
  }
}
