import { clamp, segmentCircleIntersect } from '../../../shared/math.js';
import {
  FB_FLAG_BONUS_FRUIT,
  FB_FLAG_CRITICAL,
  FB_FLAG_DOUBLE_POINTS,
  FB_FLAG_FRENZY,
  FB_FLAG_SHELL_CHIP,
  FB_FLAG_SLOW_MO,
  FB_FLAG_WIDE_BLADE,
  FEEDBACK_BOMB,
  FEEDBACK_COMBO,
  FEEDBACK_GAME_OVER,
  FEEDBACK_GAME_START,
  FEEDBACK_GEODE_HIT,
  FEEDBACK_GEODE_SHATTER,
  FEEDBACK_GEODE_SPAWN,
  FEEDBACK_MISS,
  FEEDBACK_POWER_UP,
  FEEDBACK_SLICE,
  FEEDBACK_STAGE_UP,
  FEEDBACK_WHOOSH,
  FRUIT_WEIGHT_HEAVY,
  FRUIT_WEIGHT_LIGHT,
  FRUIT_WEIGHT_MEDIUM,
  FRUIT_WEIGHT_UI,
  GEODE_CODE_FRENZY,
  GEODE_CODE_RELIC,
  GEODE_CODE_SWARM,
  POWER_CODE_COMBO_EXTEND,
  POWER_CODE_DOUBLE_POINTS,
  POWER_CODE_FRENZY,
  POWER_CODE_RESET_LIVES,
  POWER_CODE_SLOW_MO,
  POWER_CODE_TIME_BONUS,
  POWER_CODE_WIDE_BLADE,
  type GameCommandAction,
} from '../../../shared/protocol.js';
import type { SoundEngine } from '../../audio/soundEngine.js';
import type { ControllerState } from '../../input/controllerPipeline.js';
import type { RenderScene } from './renderer.js';
import {
  COMBO_SLICE_COLOR,
  FRUIT_SPECS,
  GEODE_FRENZY_THEMES,
  GEODE_KINDS,
  PLAYABLE_FRUITS,
  RELIC_POWER_SPECS,
  type ActivePowerState,
  type BonusBanner,
  type CrystalShard,
  type FloatingText,
  type FrenzyCoreVariant,
  type FruitEntity,
  type FruitKind,
  type GameHudSnapshot,
  type GameMode,
  type GamePhase,
  type GeodeEntity,
  type GeodeFocusSnapshot,
  type GeodeKind,
  type JuiceParticle,
  type LabTarget,
  type MenuAction,
  type PacingPhase,
  type RelicPowerKind,
  type ShatterRing,
  type ShellPlateShard,
  type SlashFlash,
  type TrailPoint,
  type WorldEvent,
} from './types.js';
import {
  computeGameOverLayout,
  computeMenuLayout,
  computePauseLayout,
  relayoutCards,
  type RowLayout,
} from './layout.js';
import {
  createGeodeSpawnParams,
  GEODE_GRAVITY_FACTOR,
  pickRelicPower,
  solveBallisticLaunch,
  WaveDirector,
  type LaunchPlanItem,
} from './waveDirector.js';
import { stageAt } from './difficultyLadder.js';
import { GeodeDirector } from './geodeDirector.js';

export interface EngineCallbacks {
  onFeedback: (kind: number, intensity?: number, detail?: number, flags?: number) => void;
  onHudChange?: (hud: GameHudSnapshot) => void;
  onOpenLeaderboard?: () => void;
}

function fruitWeightTier(kind: FruitKind): number {
  switch (kind) {
    case 'watermelon':
    case 'pineapple':
    case 'dragonfruit':
    case 'pomegranate':
      return FRUIT_WEIGHT_HEAVY;
    case 'strawberry':
    case 'lemon':
    case 'kiwi':
      return FRUIT_WEIGHT_LIGHT;
    default:
      return FRUIT_WEIGHT_MEDIUM;
  }
}

function geodeKindCode(kind: GeodeKind): number {
  switch (kind) {
    case 'geode_frenzy':
      return GEODE_CODE_FRENZY;
    case 'geode_swarm':
      return GEODE_CODE_SWARM;
    case 'geode_relic':
      return GEODE_CODE_RELIC;
  }
}

function relicPowerCode(power: RelicPowerKind): number {
  switch (power) {
    case 'slow_mo':
      return POWER_CODE_SLOW_MO;
    case 'frenzy':
      return POWER_CODE_FRENZY;
    case 'double_points':
      return POWER_CODE_DOUBLE_POINTS;
    case 'reset_lives':
      return POWER_CODE_RESET_LIVES;
    case 'time_bonus':
      return POWER_CODE_TIME_BONUS;
    case 'wide_blade':
      return POWER_CODE_WIDE_BLADE;
    case 'combo_extend':
      return POWER_CODE_COMBO_EXTEND;
  }
}

const STORAGE_BEST_CLASSIC = 'prism_cleave_best_classic';
const STORAGE_BEST_ZEN = 'prism_cleave_best_zen';
const STORAGE_BEST_STAGE_CLASSIC = 'prism_cleave_best_stage_classic';
const STORAGE_CLASSIC_RUN_LOG = 'prism_cleave_classic_run_log';
const RUN_LOG_MAX = 50;
const STAGE_BANNER_COLOR = '#e4d8ff';
const LEGACY_BEST_CLASSIC = 'gyro_dojo_best_classic';
const LEGACY_BEST_ZEN = 'gyro_dojo_best_zen';
const MAX_ACTIVE_SHARDS = 84;
const MAX_ACTIVE_PARTICLES = 160;

interface StrokeSample {
  x: number;
  y: number;
  timeMs: number;
}

interface PendingLaunch {
  spawnAtSec: number;
  item: LaunchPlanItem;
}

interface FocusStateInternal {
  geodeId: number;
  kind: 'geode_frenzy' | 'geode_swarm';
  hits: number;
  swarmCount: number;
  remainingSec: number;
  durationSec: number;
  lastHitMs: number;
  hitPop: number;
  recoilX: number;
  recoilY: number;
  recoilVx: number;
  recoilVy: number;
}

export { computeClassicGameOverLayout, type ClassicGameOverLayout } from './layout.js';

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
  private geodes: GeodeEntity[] = [];
  private savedPlayingGeodes: GeodeEntity[] = [];
  private shellPlates: ShellPlateShard[] = [];
  private focusState: FocusStateInternal | null = null;
  private activePower: ActivePowerState | null = null;
  private banner: BonusBanner | null = null;
  private nextGeodeAtSec = 18;
  private geodeDirector = new GeodeDirector();
  /** Classic ladder bookkeeping */
  private stageIndex = 0;
  private stageName = '';
  private bestStageClassic = 0;
  private classicSoftCap = 5;
  private deathCause: 'bomb' | 'misses' | null = null;
  private newStageRecord = false;
  private missesByStage: number[] = [];
  private livesAtPeakStart: number | null = null;
  private peakClearedClean = false;
  private lastCombo4AtSec = -Infinity;
  private lastGeodeKind: GeodeKind | null = null;
  private events: WorldEvent[] = [];
  private pendingLaunches: PendingLaunch[] = [];
  private shards: CrystalShard[] = [];
  private shatterRings: ShatterRing[] = [];
  private particles: JuiceParticle[] = [];
  private texts: FloatingText[] = [];
  private flashes: SlashFlash[] = [];
  private trail: TrailPoint[] = [];
  private labTargets: LabTarget[] = [];
  /** Menu plaque placement (from the card layout), read by the host page each frame (getMenuPlaque). */
  private plaque = { top: 0, scale: 1 };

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
  private lastSliceFeedbackMs = -Infinity;
  private lastWhooshFeedbackMs = -Infinity;

  private activePowerFlags(): number {
    if (!this.activePower) return 0;
    switch (this.activePower.kind) {
      case 'double_points':
        return FB_FLAG_DOUBLE_POINTS;
      case 'wide_blade':
        return FB_FLAG_WIDE_BLADE;
      case 'slow_mo':
        return FB_FLAG_SLOW_MO;
      case 'frenzy':
        return FB_FLAG_FRENZY;
      default:
        return 0;
    }
  }

  constructor(sound: SoundEngine, callbacks: EngineCallbacks) {
    this.sound = sound;
    this.callbacks = callbacks;
    this.bestClassic =
      Number(localStorage.getItem(STORAGE_BEST_CLASSIC) ?? localStorage.getItem(LEGACY_BEST_CLASSIC) ?? 0) || 0;
    this.bestStageClassic = Number(localStorage.getItem(STORAGE_BEST_STAGE_CLASSIC) ?? 0) || 0;
    this.bestZen =
      Number(localStorage.getItem(STORAGE_BEST_ZEN) ?? localStorage.getItem(LEGACY_BEST_ZEN) ?? 0) || 0;
    this.setupMenu();
  }

  /**
   * Layout-only: the cards on screen keep their identity (id, spawn time, spin, hover) and just move
   * to the new layout, so the renderer sees no card vanish (no ghost fades, no replayed rise-in).
   */
  resize(width: number, height: number): void {
    const w = Math.max(320, width);
    const h = Math.max(240, height);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    const now = performance.now();
    if (this.phase === 'menu') {
      // no emitHud: the HUD snapshot (and the phone's game state) did not change; the DOM plaque
      // reads getMenuPlaque() in the render frame
      this.entities = relayoutCards(this.entities, this.buildMenuCards(now));
    } else if (this.phase === 'gameover') {
      this.entities = relayoutCards(this.entities, this.buildGameOverCards(now));
    } else if (this.phase === 'paused') {
      this.entities = relayoutCards(this.entities, this.buildPauseCards(now));
    } else if (this.phase === 'lab') {
      this.relayoutLab();
    }
  }

  /** Lab on resize: targets clamped back into the spawn area, the MENU geode back to its corner. */
  private relayoutLab(): void {
    if (this.labTargets.length === 0) {
      this.spawnLabTarget();
    } else {
      const padX = this.width * 0.18;
      const padY = this.height * 0.22;
      const radius = Math.min(this.width, this.height) * 0.052;
      for (const t of this.labTargets) {
        t.x = clamp(t.x, padX, this.width - padX);
        t.y = clamp(t.y, padY, this.height - padY);
        t.radius = radius;
      }
    }
    const minDim = Math.min(this.width, this.height);
    for (const e of this.entities) {
      if (e.menuAction !== 'back_menu') continue;
      e.x = e.anchorX = this.width * 0.12;
      e.y = e.anchorY = this.height * 0.8;
      e.radius = clamp(minDim * 0.038, 22, 33);
    }
  }

  resetBladeStroke(): void {
    this.hasPrevBlade = false;
    this.strokeSamples = [];
  }

  /** Refresh the cards on screen (e.g. after the leaderboard closes) without re-creating them. */
  refreshActiveOrbs(): void {
    const now = performance.now();
    if (this.phase === 'menu') {
      this.entities = relayoutCards(this.entities, this.buildMenuCards(now));
    } else if (this.phase === 'gameover') {
      this.entities = relayoutCards(this.entities, this.buildGameOverCards(now));
    } else if (this.phase === 'paused') {
      this.entities = relayoutCards(this.entities, this.buildPauseCards(now));
    }
  }

  /** Menu only: where the DOM "Classifica" plaque goes (CSS px top, scale), from the card layout. Local, never sent. */
  getMenuPlaque(): { top: number; scale: number } | null {
    return this.phase === 'menu' ? this.plaque : null;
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
      stageIndex: this.mode === 'classic' ? this.stageIndex : 0,
      stageName: this.mode === 'classic' ? this.stageName : '',
      bestStageClassic: this.bestStageClassic,
      deathCause: this.deathCause,
      newStageRecord: this.newStageRecord,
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
      text: 'CENTERED',
      color: '#7dd3fc',
      size: 24,
      life: 0.7,
      maxLife: 0.7,
    });
  }

  enterMenu(): void {
    this.savedPlayingEntities = [];
    this.savedPlayingGeodes = [];
    this.geodes = [];
    this.shellPlates = [];
    this.focusState = null;
    this.activePower = null;
    this.banner = null;
    this.pendingLaunches = [];
    this.waveDirector.reset();
    this.resumeSlowMoSec = 0;
    this.lastSliceFeedbackMs = -Infinity;
    this.lastWhooshFeedbackMs = -Infinity;
    this.setupMenu();
  }

  enterLab(): void {
    this.phase = 'lab';
    this.entities = [];
    this.savedPlayingEntities = [];
    this.savedPlayingGeodes = [];
    this.geodes = [];
    this.shellPlates = [];
    this.focusState = null;
    this.activePower = null;
    this.banner = null;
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
    this.savedPlayingGeodes = this.geodes;
    this.geodes = [];
    this.phase = 'paused';
    this.spawnPauseOrbs();
    this.emitHud();
  }

  resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.entities = this.savedPlayingEntities;
    this.savedPlayingEntities = [];
    this.geodes = this.savedPlayingGeodes;
    this.savedPlayingGeodes = [];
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
    this.geodes = [];
    this.savedPlayingGeodes = [];
    this.shellPlates = [];
    this.focusState = null;
    this.activePower = null;
    this.banner = null;
    this.lastGeodeKind = null;
    this.nextGeodeAtSec = mode === 'zen' ? 13 + Math.random() * 4 : 18 + Math.random() * 5;
    this.geodeDirector.reset();
    this.stageIndex = 0;
    this.stageName = '';
    this.classicSoftCap = 5;
    this.deathCause = null;
    this.newStageRecord = false;
    this.missesByStage = [];
    this.livesAtPeakStart = null;
    this.peakClearedClean = false;
    this.lastCombo4AtSec = -Infinity;
    this.pendingLaunches = [];
    this.shards = [];
    this.shatterRings = [];
    this.labTargets = [];
    this.comboCount = 0;
    this.lastSliceFeedbackMs = -Infinity;
    this.lastWhooshFeedbackMs = -Infinity;
    this.waveDirector.reset();
    this.sound.playGameStart();
    this.callbacks.onFeedback(FEEDBACK_GAME_START, 1, mode === 'zen' ? 1 : 0, 0);
    this.emitHud();
  }

  private setupMenu(): void {
    this.phase = 'menu';
    this.labTargets = [];
    this.entities = this.buildMenuCards(performance.now());
    this.emitHud();
  }

  /** The three mode cards at the current layout (fresh entities; resize re-uses the old ones). */
  private buildMenuCards(now: number): FruitEntity[] {
    const L = computeMenuLayout(this.width, this.height);
    this.plaque = { top: L.plaqueTop, scale: L.plaqueScale };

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
        title: 'CLASSIC',
        subtitle: '3 lives · Avoid bombs',
        badge: this.bestClassic > 0 ? `BEST ${this.bestClassic}` : 'ARCADE',
        color: '#34d399',
        rotY: 0.3,
        vrY: 0.85,
      },
      {
        kind: 'orange',
        action: 'start_zen',
        title: 'ZEN 60s',
        subtitle: '60s · No bombs',
        badge: this.bestZen > 0 ? `BEST ${this.bestZen}` : 'RELAX',
        color: '#fb923c',
        rotY: 1.1,
        vrY: -0.92,
      },
      {
        kind: 'pomegranate',
        action: 'open_lab',
        title: 'SENSOR LAB',
        subtitle: 'Targets · Calibration',
        badge: 'PRACTICE',
        color: '#fb7185',
        secondary: true,
        rotY: 2.0,
        vrY: 0.88,
      },
    ];

    return defs.map((d, idx) => this.makeCard(L, idx, now, {
      kind: d.kind,
      radius: L.radius * (d.secondary ? 0.94 : 1.0),
      rotY: d.rotY,
      rotZ: idx % 2 === 0 ? -0.14 : 0.14,
      vrX: 0.28,
      vrY: d.vrY,
      vrZ: 0.14,
      menuAction: d.action,
      menuTitle: d.title,
      menuSubtitle: d.subtitle,
      menuBadge: d.badge,
      menuRingColor: d.color,
      menuIsSecondary: d.secondary,
    }));
  }

  private makeCard(
    L: RowLayout,
    idx: number,
    now: number,
    f: Pick<FruitEntity, 'kind' | 'radius' | 'rotY' | 'rotZ' | 'vrX' | 'vrY' | 'vrZ' | 'menuAction' | 'menuTitle' | 'menuSubtitle' | 'menuBadge' | 'menuRingColor' | 'menuIsSecondary'>,
  ): FruitEntity {
    const ax = L.startX + idx * L.stepX;
    return {
      id: this.nextId++,
      x: ax,
      y: L.cy,
      anchorX: ax,
      anchorY: L.cy,
      vx: 0,
      vy: 0,
      rotX: 0.2,
      spawnedAtMs: now,
      enteredScreen: true,
      menuCardWidth: L.cardW,
      hoverAmount: 0,
      ...f,
    };
  }

  private spawnGameOverOrbs(): void {
    this.entities = this.buildGameOverCards(performance.now());
  }

  private buildGameOverCards(now: number): FruitEntity[] {
    const isClassic = this.mode === 'classic';
    const L = computeGameOverLayout(this.width, this.height, isClassic);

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
        title: 'PLAY AGAIN',
        subtitle: isClassic ? 'Classic Mode' : 'Zen Mode',
        badge: 'NEW RUN',
        color: '#34d399',
        vrY: 1.0,
      },
      {
        kind: 'banana',
        action: 'back_menu',
        title: 'MENU',
        subtitle: 'Change mode',
        badge: 'HOME',
        color: '#facc15',
        secondary: true,
        vrY: -1.05,
      },
    ];

    return defs.map((d, idx) => this.makeCard(L, idx, now, {
      kind: d.kind,
      radius: L.radius * (d.secondary ? 0.95 : 1.0),
      rotY: idx * 0.7,
      rotZ: idx % 2 === 0 ? 0.1 : -0.2,
      vrX: 0.36,
      vrY: d.vrY,
      vrZ: 0.16,
      menuAction: d.action,
      menuTitle: d.title,
      menuSubtitle: d.subtitle,
      menuBadge: d.badge,
      menuRingColor: d.color,
      menuIsSecondary: d.secondary,
    }));
  }

  private spawnPauseOrbs(): void {
    this.entities = this.buildPauseCards(performance.now());
  }

  private buildPauseCards(now: number): FruitEntity[] {
    const L = computePauseLayout(this.width, this.height);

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
        title: 'RESUME',
        subtitle: 'Continue game',
        badge: 'PLAY',
        color: '#34d399',
        vrY: 0.95,
      },
      {
        kind: 'banana',
        action: 'back_menu',
        title: 'MENU',
        subtitle: 'Quit game',
        badge: 'HOME',
        color: '#facc15',
        secondary: true,
        vrY: -0.95,
      },
    ];

    return defs.map((d, idx) => this.makeCard(L, idx, now, {
      kind: d.kind,
      radius: L.radius,
      rotY: idx * 0.8,
      rotZ: idx % 2 === 0 ? 0.1 : -0.2,
      vrX: 0.34,
      vrY: d.vrY,
      vrZ: 0.16,
      menuAction: d.action,
      menuTitle: d.title,
      menuSubtitle: d.subtitle,
      menuBadge: d.badge,
      menuRingColor: d.color,
      menuIsSecondary: d.secondary,
    }));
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
    this.savedPlayingGeodes = [];
    this.geodes = [];
    this.focusState = null;
    this.activePower = null;
    this.banner = null;
    this.pendingLaunches = [];
    if (this.mode === 'classic') this.recordClassicRun();
    if (this.mode === 'classic' && this.score > this.bestClassic) {
      this.bestClassic = this.score;
      localStorage.setItem(STORAGE_BEST_CLASSIC, String(this.bestClassic));
    } else if (this.mode === 'zen' && this.score > this.bestZen) {
      this.bestZen = this.score;
      localStorage.setItem(STORAGE_BEST_ZEN, String(this.bestZen));
    }
    if (this.mode === 'zen') {
      this.callbacks.onFeedback(FEEDBACK_GAME_OVER, 0.9, 1, 0);
    }
    this.spawnGameOverOrbs();
    this.emitHud();
  }

  private recordClassicRun(): void {
    const stageReached = Math.max(1, this.stageIndex);
    this.newStageRecord = stageReached > this.bestStageClassic;
    if (this.newStageRecord) {
      this.bestStageClassic = stageReached;
      localStorage.setItem(STORAGE_BEST_STAGE_CLASSIC, String(stageReached));
    }
    let log: unknown[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_CLASSIC_RUN_LOG) ?? '[]');
      if (Array.isArray(parsed)) log = parsed;
    } catch {
      log = [];
    }
    log.push({
      at: new Date().toISOString(),
      score: this.score,
      durationSec: Math.round(this.elapsedPlaySec * 10) / 10,
      stageReached,
      cause: this.deathCause ?? 'misses',
      missesByStage: Array.from({ length: stageReached }, (_, i) => this.missesByStage[i] ?? 0),
    });
    localStorage.setItem(STORAGE_CLASSIC_RUN_LOG, JSON.stringify(log.slice(-RUN_LOG_MAX)));
  }

  private onClassicPlan(plan: { stageIndex: number; stageName: string; maxOnScreen: number; pacingPhase: PacingPhase }): void {
    this.classicSoftCap = plan.maxOnScreen;
    if (plan.stageIndex !== this.stageIndex) {
      const prevStage = this.stageIndex;
      this.stageIndex = plan.stageIndex;
      this.stageName = plan.stageName;
      if (prevStage > 0 && plan.stageIndex > prevStage) {
        this.callbacks.onFeedback(
          FEEDBACK_STAGE_UP,
          clamp(0.65 + plan.stageIndex * 0.06, 0.7, 1.15),
          plan.stageIndex,
          0,
        );
      }
      if (!this.banner && !this.focusState) {
        this.showBonusBanner(`STAGE ${plan.stageIndex}`, plan.stageName.toUpperCase(), STAGE_BANNER_COLOR, 1.2);
      }
      this.emitHud();
    }
    if (plan.pacingPhase !== this.pacingPhase) {
      if (plan.pacingPhase === 'peak') this.livesAtPeakStart = this.lives;
      if (this.pacingPhase === 'peak' && plan.pacingPhase === 'breather' && this.livesAtPeakStart !== null) {
        this.peakClearedClean = this.lives >= this.livesAtPeakStart;
      }
    }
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
      isBonusFruit: item.isBonusFruit,
      gravityScale: item.gravityScale,
    });
  }

  private scheduleNextWave(): void {
    const softCap = this.mode === 'classic' ? this.classicSoftCap : 14;
    if (this.entities.length >= softCap) {
      this.waveTimerSec = 0.18;
      return;
    }

    const plan = this.waveDirector.planNextWave({
      width: this.width,
      height: this.height,
      elapsedSec: this.elapsedPlaySec,
      mode: this.mode,
      frenzyActive: this.activePower?.kind === 'frenzy',
    });

    if (plan.pacingPhase === 'breather' && this.entities.some((e) => e.vy < 0)) {
      this.waveTimerSec = 0.22;
      return;
    }

    if (this.mode === 'classic') this.onClassicPlan(plan);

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

  spawnGeode(forcedKind?: GeodeKind, forcedRelicPower?: RelicPowerKind): GeodeEntity {
    let kind = forcedKind;
    if (!kind) {
      const candidates = GEODE_KINDS.filter((k) => k !== this.lastGeodeKind);
      const pool = candidates.length > 0 ? candidates : [...GEODE_KINDS];
      kind = pool[Math.floor(Math.random() * pool.length)] ?? 'geode_frenzy';
    }
    this.lastGeodeKind = kind;

    const launch = createGeodeSpawnParams(kind, this.width, this.height);
    let color = '#2fe0a0';
    let hex3d = 0x2fe0a0;
    let coreVariant: FrenzyCoreVariant = 0;
    let relicPower: RelicPowerKind | undefined;

    if (kind === 'geode_frenzy') {
      const theme = GEODE_FRENZY_THEMES[Math.floor(Math.random() * GEODE_FRENZY_THEMES.length)] ?? GEODE_FRENZY_THEMES[0];
      color = theme.primary;
      hex3d = theme.hex3d;
      coreVariant = (Math.floor(Math.random() * 3) % 3) as FrenzyCoreVariant;
    } else if (kind === 'geode_relic') {
      relicPower = forcedRelicPower ?? pickRelicPower(this.mode, this.lives, this.maxLives);
      const spec = RELIC_POWER_SPECS[relicPower];
      color = spec.color;
      hex3d = spec.hex3d;
    }

    // Never drop bombs in the same window as a geode
    this.pendingLaunches = this.pendingLaunches.filter((pl) => pl.item.kind !== 'bomb');

    const geode: GeodeEntity = {
      id: this.nextId++,
      kind,
      x: launch.x,
      y: launch.y,
      vx: launch.vx,
      vy: launch.vy,
      radius: launch.radius,
      rotX: Math.random() * Math.PI * 2,
      rotY: Math.random() * Math.PI * 2,
      rotZ: Math.random() * Math.PI * 2,
      vrX: launch.vrX,
      vrY: launch.vrY,
      vrZ: launch.vrZ,
      spawnedAtMs: performance.now(),
      enteredScreen: false,
      crackGlow: 0,
      shellHidden: false,
      brokenPlatesMask: 0,
      visualScale: 1,
      color,
      hex3d,
      coreVariant,
      relicPower,
    };
    this.geodes.push(geode);
    this.sound.playGeodeSpawn?.();
    this.callbacks.onFeedback(FEEDBACK_GEODE_SPAWN, 0.7, geodeKindCode(kind), 0);
    return geode;
  }

  private dissolveNonFocusEntities(): void {
    for (const e of this.entities) {
      if (e.menuAction) continue;
      const col = e.kind === 'bomb' ? '#ff8a3d' : FRUIT_SPECS[e.kind].crystalPrimary;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const spd = 60 + Math.random() * 140;
        this.particles.push({
          x: e.x,
          y: e.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd - 20,
          radius: 2.2 + Math.random() * 2.5,
          color: col,
          highlight: '#ffffff',
          particleKind: 'spark',
          life: 0.35 + Math.random() * 0.25,
          maxLife: 0.6,
        });
      }
    }
    this.entities = this.entities.filter((e) => Boolean(e.menuAction));
    this.pendingLaunches = [];
  }

  private trimEffectsBudget(): void {
    if (this.shards.length > MAX_ACTIVE_SHARDS) {
      this.shards.splice(0, this.shards.length - MAX_ACTIVE_SHARDS);
    }
    if (this.particles.length > MAX_ACTIVE_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_ACTIVE_PARTICLES);
    }
  }

  private spawnPlateShard(g: GeodeEntity, plateIndex: number, dirX: number, dirY: number, speed: number): void {
    this.shellPlates.push({
      id: this.nextId++,
      geodeKind: g.kind,
      plateIndex,
      x: g.x + dirX * g.radius * 0.25,
      y: g.y + dirY * g.radius * 0.25,
      z: (Math.random() - 0.5) * 40,
      vx: dirX * speed + (Math.random() - 0.5) * 90,
      vy: dirY * speed - 120 + (Math.random() - 0.5) * 80,
      vz: (Math.random() - 0.35) * 340,
      rotX: g.rotX,
      rotY: g.rotY,
      rotZ: g.rotZ,
      vrX: (Math.random() - 0.5) * 10,
      vrY: (Math.random() - 0.5) * 10,
      vrZ: (Math.random() - 0.5) * 10,
      scale: g.radius * 1.12 * g.visualScale,
      life: 0.9 + Math.random() * 0.25,
      maxLife: 1.15,
    });
  }

  private chipOneShellPlate(g: GeodeEntity, ux: number, uy: number): void {
    for (let i = 0; i < 6; i++) {
      if ((g.brokenPlatesMask & (1 << i)) === 0) {
        g.brokenPlatesMask |= 1 << i;
        const ang = (i / 6) * Math.PI * 2;
        const dirX = ux * 0.55 + Math.cos(ang) * 0.45;
        const dirY = uy * 0.55 + Math.sin(ang) * 0.45;
        this.spawnPlateShard(g, i, dirX, dirY, 260 + Math.random() * 140);
        return;
      }
    }
  }

  private spawnShellPlateExplosion(g: GeodeEntity): void {
    for (let i = 0; i < 6; i++) {
      if ((g.brokenPlatesMask & (1 << i)) !== 0) continue;
      const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      this.spawnPlateShard(g, i, Math.cos(a), Math.sin(a), 310 + Math.random() * 240);
    }
    g.brokenPlatesMask = 0b111111;
  }

  private emitGeodeHitVfx(
    g: GeodeEntity,
    ux: number,
    uy: number,
    hitX: number,
    hitY: number,
    rockCount: number,
    crystalCount: number,
    sparkCount: number,
  ): void {
    for (let i = 0; i < rockCount + crystalCount; i++) {
      const isRock = i < rockCount;
      const a = Math.random() * Math.PI * 2;
      const spd = 120 + Math.random() * 300;
      this.shards.push({
        id: this.nextId++,
        kind: 'pomegranate',
        variant: (i % 2) as 0 | 1,
        geodeKind: g.kind,
        isRockShard: isRock,
        tintHex: g.hex3d,
        x: hitX + (Math.random() - 0.5) * g.radius * 0.35,
        y: hitY + (Math.random() - 0.5) * g.radius * 0.35,
        z: (Math.random() - 0.5) * g.radius * 0.6,
        vx: Math.cos(a) * spd + ux * 110,
        vy: Math.sin(a) * spd + uy * 110 - 60,
        vz: (Math.random() - 0.45) * 320,
        rotX: Math.random() * Math.PI * 2,
        rotY: Math.random() * Math.PI * 2,
        rotZ: Math.random() * Math.PI * 2,
        vrX: (Math.random() - 0.5) * 14,
        vrY: (Math.random() - 0.5) * 14,
        vrZ: (Math.random() - 0.5) * 14,
        scale: g.radius * (isRock ? 0.55 + Math.random() * 0.35 : 0.48 + Math.random() * 0.4),
        life: 0.75 + Math.random() * 0.4,
        maxLife: 1.15,
      });
    }

    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 110 + Math.random() * 280;
      this.particles.push({
        x: hitX,
        y: hitY,
        vx: Math.cos(a) * spd + ux * 80,
        vy: Math.sin(a) * spd + uy * 80 - 20,
        radius: 2.4 + Math.random() * 3.6,
        color: i % 3 === 0 ? '#ffffff' : g.color,
        highlight: '#ffffff',
        particleKind: 'spark',
        life: 0.35 + Math.random() * 0.3,
        maxLife: 0.65,
      });
    }

    const chord = g.radius * g.visualScale * 0.85;
    this.flashes.push({
      ax: g.x - ux * chord,
      ay: g.y - uy * chord,
      bx: g.x + ux * chord,
      by: g.y + uy * chord,
      color: g.color,
      life: 0.16,
      maxLife: 0.16,
    });
    this.trimEffectsBudget();
  }

  private showBonusBanner(headline: string, detail: string, color: string, durationSec = 2.0): void {
    this.banner = { headline, detail, color, life: durationSec, maxLife: durationSec };
  }

  private activateRelicPower(power: RelicPowerKind): void {
    const spec = RELIC_POWER_SPECS[power];
    if (power === 'reset_lives') {
      this.lives = this.maxLives;
      this.events.push({ type: 'livesRestored', lives: this.lives });
      this.showBonusBanner('3 LIVES!', 'PRISM REBIRTH', spec.color);
      this.emitHud();
    } else if (power === 'time_bonus') {
      this.timeLeftSec = Math.min(99, this.timeLeftSec + 8);
      this.showBonusBanner('+8 SECONDS', 'ZEN DILATION', spec.color);
      this.emitHud();
    } else {
      this.activePower = {
        kind: power,
        label: spec.label,
        hudLabel: spec.hudLabel,
        color: spec.color,
        hex3d: spec.hex3d,
        remainingSec: spec.durationSec,
        durationSec: spec.durationSec,
      };
      if (power === 'frenzy') {
        this.pendingLaunches = this.pendingLaunches.filter((pl) => pl.item.kind !== 'bomb');
        this.entities = this.entities.filter((e) => {
          if (e.kind !== 'bomb') return true;
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            this.particles.push({
              x: e.x,
              y: e.y,
              vx: Math.cos(a) * 140,
              vy: Math.sin(a) * 140,
              radius: 3,
              color: spec.color,
              highlight: '#ffffff',
              particleKind: 'spark',
              life: 0.4,
              maxLife: 0.4,
            });
          }
          return false;
        });
        this.waveTimerSec = Math.min(this.waveTimerSec, 0.25);
      }
      const bannerMap: Record<RelicPowerKind, { headline: string; detail: string }> = {
        slow_mo: { headline: 'SLOW-MO', detail: `CHRONO-STASIS · ${spec.durationSec}s` },
        frenzy: { headline: 'DOUBLE FRUIT', detail: `FRENZY · NO BOMBS · ${spec.durationSec}s` },
        double_points: { headline: '2× POINTS', detail: `PRISM RESONANCE · ${spec.durationSec}s` },
        wide_blade: { headline: 'WIDE BLADE', detail: `BOOSTED SLASH · ${spec.durationSec}s` },
        combo_extend: { headline: '2×+ COMBO', detail: `CRYSTAL CHAIN · ${spec.durationSec}s` },
        reset_lives: { headline: '3 LIVES!', detail: 'PRISM REBIRTH' },
        time_bonus: { headline: '+8 SECONDS', detail: 'ZEN DILATION' },
      };
      const copy = bannerMap[power];
      this.showBonusBanner(copy.headline, copy.detail, spec.color);
    }

    this.sound.playGeodeShatter?.('geode_relic');
    this.sound.playPowerUp?.(power);
    this.callbacks.onFeedback(FEEDBACK_POWER_UP, 1, relicPowerCode(power), this.activePowerFlags());
    this.shakeStrength = Math.max(this.shakeStrength, 10);
    this.screenFlashColor = spec.color;
    this.screenFlashAlpha = 0.22;
  }

  private sliceGeode(
    g: GeodeEntity,
    ux: number,
    uy: number,
    hitX: number,
    hitY: number,
    nowMs: number,
  ): boolean {
    if (g.kind === 'geode_relic') {
      this.spawnShellPlateExplosion(g);
      this.emitGeodeHitVfx(g, ux, uy, hitX, hitY, 6, 12, 22);
      this.shatterRings.push({
        x: g.x,
        y: g.y,
        radius: g.radius * 0.45,
        maxRadius: g.radius * 3.1,
        color: g.color,
        angle: Math.atan2(uy, ux),
        life: 0.34,
        maxLife: 0.34,
      });
      this.activateRelicPower(g.relicPower ?? 'double_points');
      return true;
    }

    // geode_frenzy or geode_swarm -> Focus Mode
    if (!this.focusState) {
      this.dissolveNonFocusEntities();
      this.geodes = [g];
      const dur = g.kind === 'geode_frenzy' ? 2.8 : 2.5;
      this.focusState = {
        geodeId: g.id,
        kind: g.kind,
        hits: 1,
        swarmCount: 5,
        remainingSec: dur,
        durationSec: dur,
        lastHitMs: nowMs,
        hitPop: 1,
        recoilX: 0,
        recoilY: 0,
        recoilVx: clamp(ux * 180, -240, 240),
        recoilVy: clamp(uy * 180, -240, 240),
      };
      g.vx = 0;
      g.vy = 0;
      g.crackGlow = 0.22;
      g.vrX = clamp(-uy * 2.8, -4.5, 4.5);
      g.vrY = clamp(ux * 3.2, -4.5, 4.5);
      g.vrZ = clamp((ux - uy) * 1.4, -3.0, 3.0);
      this.emitGeodeHitVfx(g, ux, uy, hitX, hitY, 1, 0, 4);
      this.shakeStrength = Math.max(this.shakeStrength, 2.2);
      this.sound.playGeodeFocusHit?.(1);
      this.lastSliceFeedbackMs = nowMs;
      this.callbacks.onFeedback(FEEDBACK_GEODE_HIT, 0.75, 1, this.activePowerFlags());
      return false;
    }

    if (this.focusState.geodeId !== g.id) {
      return false;
    }
    if (nowMs - this.focusState.lastHitMs < 55) {
      return false;
    }

    this.focusState.hits++;
    this.focusState.lastHitMs = nowMs;
    this.focusState.hitPop = 1;
    this.focusState.recoilVx = clamp(this.focusState.recoilVx + ux * 240, -320, 320);
    this.focusState.recoilVy = clamp(this.focusState.recoilVy + uy * 240, -320, 320);
    if (this.focusState.kind === 'geode_swarm') {
      this.focusState.swarmCount = Math.min(15, 5 + Math.floor(this.focusState.hits / 2));
    }
    g.crackGlow = clamp(0.18 + this.focusState.hits * 0.055, 0.18, 1.0);
    g.vrX = clamp(g.vrX - uy * 3.2, -5.0, 5.0);
    g.vrY = clamp(g.vrY + ux * 3.6, -5.5, 5.5);
    g.vrZ = clamp(g.vrZ + (ux - uy) * 1.2, -3.5, 3.5);

    const chipped = this.focusState.hits % 3 === 0 && this.focusState.hits <= 12;
    if (chipped) {
      this.chipOneShellPlate(g, ux, uy);
    }

    this.emitGeodeHitVfx(g, ux, uy, hitX, hitY, 1, 0, 4);
    this.shakeStrength = Math.max(this.shakeStrength, 1.8);
    this.sound.playGeodeFocusHit?.(this.focusState.hits);
    this.lastSliceFeedbackMs = nowMs;
    this.callbacks.onFeedback(
      FEEDBACK_GEODE_HIT,
      clamp(0.4 + this.focusState.hits * 0.045, 0.4, 1.15),
      this.focusState.hits,
      (chipped ? FB_FLAG_SHELL_CHIP : 0) | this.activePowerFlags(),
    );
    return false;
  }

  private shatterFocusedGeode(g: GeodeEntity, focus: FocusStateInternal, nowMs: number): void {
    this.spawnShellPlateExplosion(g);
    this.shatterRings.push({
      x: g.x,
      y: g.y,
      radius: g.radius * 0.5,
      maxRadius: g.radius * 3.4,
      color: g.color,
      angle: 0,
      life: 0.38,
      maxLife: 0.38,
    });
    this.sound.playGeodeShatter?.(g.kind);
    this.callbacks.onFeedback(
      FEEDBACK_GEODE_SHATTER,
      clamp(0.7 + focus.hits * 0.04, 0.7, 1.35),
      g.kind === 'geode_swarm' ? GEODE_CODE_SWARM : GEODE_CODE_FRENZY,
      this.activePowerFlags(),
    );
    this.hitstopUntilMs = nowMs + 65;
    this.shakeStrength = 14;
    this.screenFlashColor = g.color;
    this.screenFlashAlpha = 0.28;

    this.geodes = this.geodes.filter((it) => it.id !== g.id);
    this.focusState = null;

    if (g.kind === 'geode_frenzy') {
      // Shatter inner crystals simultaneously with the broken shell — zero lingering crystal!
      this.emitGeodeHitVfx(g, 1, 0, g.x, g.y, 4, 18, 24);
      const mult = this.activePower?.kind === 'double_points' ? 2 : 1;
      const bonus = (focus.hits + Math.floor(focus.hits * 0.5)) * mult;
      this.score += bonus;
      this.events.push({ type: 'slice', x: g.x, y: g.y, color: g.color, points: bonus });
      this.emitHud();
      this.showBonusBanner(`+${bonus} POINTS`, `FURY GEODE · ${focus.hits} HITS`, g.color);
      this.resumeSlowMoSec = 0.25;
      this.waveTimerSec = 0.85;
      return;
    }

    // geode_swarm: shatter cleanly and schedule staggered bonus fruits from edges/bottom (no center clump, no insta-slice)
    this.emitGeodeHitVfx(g, 1, 0, g.x, g.y, 4, 14, 20);

    const count = focus.swarmCount;
    const minDim = Math.min(this.width, this.height);
    const stepDelay = 0.14;
    const initialDelay = 0.38;
    for (let i = 0; i < count; i++) {
      const kind = PLAYABLE_FRUITS[Math.floor(Math.random() * PLAYABLE_FRUITS.length)] ?? 'watermelon';
      const radius = minDim * FRUIT_SPECS[kind].baseRadius;
      const lane = i % 3;
      let x0: number;
      let y0: number;
      let apexX: number;
      if (lane === 0) {
        // Left flank volley
        x0 = -radius * 0.6;
        y0 = this.height * (0.62 + Math.random() * 0.14);
        apexX = this.width * (0.38 + Math.random() * 0.34);
      } else if (lane === 1) {
        // Right flank volley
        x0 = this.width + radius * 0.6;
        y0 = this.height * (0.62 + Math.random() * 0.14);
        apexX = this.width * (0.28 + Math.random() * 0.34);
      } else {
        // Bottom geode rim arc
        x0 = this.width * (0.22 + Math.random() * 0.56);
        y0 = this.height + radius + 20;
        apexX = this.width * (0.18 + Math.random() * 0.64);
      }
      const apexY = this.height * (0.18 + (i % 3) * 0.06 + Math.random() * 0.04);
      const sol = solveBallisticLaunch(this.width, this.height, x0, y0, apexX, apexY);
      const travelDir = sol.vx >= 0 ? 1 : -1;
      const item: LaunchPlanItem = {
        delaySec: initialDelay + i * stepDelay,
        kind,
        x: x0,
        y: y0,
        vx: sol.vx,
        vy: sol.vy,
        radius,
        vrX: (Math.random() - 0.5) * 3.4,
        vrY: (Math.random() - 0.5) * 4.0,
        vrZ: travelDir * (1.2 + Math.random() * 1.4),
        formation: 'side_volley',
        apexX: sol.apexX,
        apexY: sol.apexY,
        tApex: sol.tApex,
        launchAngleDeg: sol.launchAngleDeg,
        isBonusFruit: true,
        gravityScale: 1,
      };
      this.pendingLaunches.push({
        spawnAtSec: this.elapsedPlaySec + item.delaySec,
        item,
      });
    }

    this.showBonusBanner(`+${count} FRUITS`, 'BONUS SWARM · SLICE THEM ALL', g.color);
    this.waveTimerSec = Math.max(2.0, initialDelay + count * stepDelay + 0.9);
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
      this.callbacks.onFeedback(FEEDBACK_BOMB, 1, 0, 0);
      this.shakeStrength = 22;
      this.screenFlashColor = '#ffffff';
      this.screenFlashAlpha = 0.82;
      this.hitstopUntilMs = nowMs + 65;
      this.deathCause = 'bomb';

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

    // Adaptive 3D crystal shards driven by exact cut plane, side of cut, and blade velocity
    const shardCount = this.shards.length >= 60 ? 6 : this.shards.length >= 36 ? 12 : 20;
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
    const sparkCount = this.particles.length >= 120 ? 8 : 16;
    for (let i = 0; i < sparkCount; i++) {
      const coneSpread = (Math.random() - 0.5) * (i < Math.floor(sparkCount * 0.65) ? 0.95 : Math.PI * 2);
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
    this.trimEffectsBudget();
    this.shakeStrength = Math.max(this.shakeStrength, 3.5);

    const soundIntensity = clamp(0.75 + (speedFactor - 0.35) * 0.28, 0.72, 1.18);

    if (entity.menuAction) {
      this.events.push({ type: 'cardSliced', id: entity.id, x: entity.x, y: entity.y, dirX: ux, dirY: uy });
      this.sound.playSlice(0, soundIntensity);
      this.lastSliceFeedbackMs = nowMs;
      this.callbacks.onFeedback(FEEDBACK_SLICE, clamp(0.6 + speedFactor * 0.2, 0.6, 1.0), FRUIT_WEIGHT_UI, 0);
      this.handleMenuAction(entity.menuAction);
      return;
    }

    // Gameplay scoring + combo tracking
    this.fruitsSliced++;
    const mult = this.activePower?.kind === 'double_points' ? 2 : 1;
    const points = spec.points * mult;
    this.score += points;
    this.events.push({ type: 'slice', x: entity.x, y: entity.y, color: spec.crystalPrimary, points });
    const comboWindowMs = this.activePower?.kind === 'combo_extend' ? 520 : 170;
    if (nowMs <= this.comboWindowEndMs) {
      this.comboCount++;
      this.comboCenterX = (this.comboCenterX + entity.x) * 0.5;
      this.comboCenterY = (this.comboCenterY + entity.y) * 0.5;
    } else {
      this.comboCount = 1;
      this.comboWindowEndMs = nowMs + comboWindowMs;
      this.comboCenterX = entity.x;
      this.comboCenterY = entity.y;
    }

    this.sound.playSlice(this.comboCount - 1, soundIntensity);
    const centrality = clamp(1 - Math.abs(eccentricity), 0.05, 1);
    const sliceIntensity = clamp(
      0.32 +
        (speedFactor - 0.35) * 0.32 +
        centrality * 0.22 +
        Math.min(this.comboCount - 1, 5) * 0.06 +
        (spec.points > 1 ? 0.14 : 0),
      0.25,
      1.35,
    );
    let sliceFlags = this.activePowerFlags();
    if (Math.abs(eccentricity) < 0.28 && speedFactor >= 1.15) {
      sliceFlags |= FB_FLAG_CRITICAL;
    }
    if (spec.points > 1 || entity.isBonusFruit) {
      sliceFlags |= FB_FLAG_BONUS_FRUIT;
    }
    this.lastSliceFeedbackMs = nowMs;
    this.callbacks.onFeedback(FEEDBACK_SLICE, sliceIntensity, fruitWeightTier(entity.kind), sliceFlags);

    if (spec.points > 1) {
      this.texts.push({
        x: entity.x,
        y: entity.y - 14,
        vy: -55,
        text: `+${points} ${spec.label.toUpperCase()}!`,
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
    const comboExtend = this.activePower?.kind === 'combo_extend';
    const minCombo = comboExtend ? 2 : 3;
    if (this.comboCount >= minCombo && nowMs > this.comboWindowEndMs) {
      const mult = this.activePower?.kind === 'double_points' ? 2 : 1;
      const bonus = (this.comboCount + (comboExtend ? 2 : 0)) * mult;
      this.score += bonus;
      this.events.push({ type: 'slice', x: this.comboCenterX, y: this.comboCenterY, color: COMBO_SLICE_COLOR, points: bonus });
      this.maxCombo = Math.max(this.maxCombo, this.comboCount);
      if (this.comboCount >= 4) this.lastCombo4AtSec = this.elapsedPlaySec;
      this.sound.playCombo(this.comboCount);
      this.callbacks.onFeedback(FEEDBACK_COMBO, clamp(bonus / 5, 0.4, 1.5), this.comboCount, this.activePowerFlags());
      this.hitstopUntilMs = nowMs + 18;
      this.shakeStrength = Math.max(this.shakeStrength, 7.5);

      this.texts.push({
        x: clamp(this.comboCenterX, 120, this.width - 120),
        y: clamp(this.comboCenterY - 24, 110, this.height - 110),
        vy: -48,
        text: `${bonus}x COMBO!`,
        subtext: `+${bonus} POINTS`,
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
        const wideBlade = this.activePower?.kind === 'wide_blade';

        // Geode collision
        if (this.phase === 'playing' && this.geodes.length > 0) {
          const geodeSurvivors: GeodeEntity[] = [];
          for (const g of this.geodes) {
            const geodeHitR = g.radius * g.visualScale * (wideBlade ? 1.25 : 1.05);
            const gRes = segmentCircleIntersect(
              this.prevBladeX,
              this.prevBladeY,
              bladeX,
              bladeY,
              g.x,
              g.y,
              geodeHitR,
            );
            if (gRes.hit) {
              const consumed = this.sliceGeode(g, ux, uy, gRes.hitX, gRes.hitY, nowMs);
              if (!consumed) geodeSurvivors.push(g);
            } else {
              geodeSurvivors.push(g);
            }
          }
          if (this.focusState) {
            const focusId = this.focusState.geodeId;
            const focused = this.geodes.find((it) => it.id === focusId);
            this.geodes = focused ? [focused] : geodeSurvivors;
          } else {
            this.geodes = geodeSurvivors;
          }
        }

        const survivors: FruitEntity[] = [];
        let phaseTransitioned = false;
        for (const entity of this.entities) {
          if (entity.menuAction && nowMs - entity.spawnedAtMs < 650) {
            survivors.push(entity);
            continue;
          }
          const wideMult = wideBlade && entity.kind !== 'bomb' ? 1.55 : 1.0;
          const hitRadius = entity.radius * FRUIT_SPECS[entity.kind].hitRadiusScale * wideMult;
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
              const errPx = Math.round(Math.hypot(res.hitX - target.x, res.hitY - target.y));
              const bullseye = errPx < target.radius * 0.25;
              this.lastSliceFeedbackMs = nowMs;
              this.callbacks.onFeedback(
                FEEDBACK_SLICE,
                bullseye ? 0.95 : 0.65,
                FRUIT_WEIGHT_UI,
                bullseye ? FB_FLAG_CRITICAL : 0,
              );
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

    if (
      !inputSuspended &&
      isActivePointer &&
      controller.isSlashing &&
      this.phase === 'playing' &&
      controller.speed > 2.35 &&
      nowMs - this.lastWhooshFeedbackMs >= 185 &&
      nowMs - this.lastSliceFeedbackMs >= 120
    ) {
      this.lastWhooshFeedbackMs = nowMs;
      this.callbacks.onFeedback(
        FEEDBACK_WHOOSH,
        clamp((controller.speed - 1.8) / 4.2, 0.25, 1.0),
        0,
        this.activePowerFlags(),
      );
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
    if (!isPaused && this.activePower?.kind === 'slow_mo') {
      timeScale *= 0.48;
    }
    if (!isPaused && this.resumeSlowMoSec > 0) {
      const progress = 1 - clamp(this.resumeSlowMoSec / 0.4, 0, 1);
      timeScale *= 0.25 + 0.75 * progress;
      this.resumeSlowMoSec = Math.max(0, this.resumeSlowMoSec - dtSec);
    }

    const simDt = dtSec * timeScale;
    const gravity = this.height * 1.12;

    if (this.phase === 'playing' && !inHitstop) {
      this.flushCombo(nowMs);

      if (this.focusState) {
        // Focus Mode: Zen countdown and wave launches pause while focusing on the geode
        const focus = this.focusState;
        const g = this.geodes.find((it) => it.id === focus.geodeId);
        if (!g) {
          this.focusState = null;
        } else {
          // Damped spring recoil driven by blade strikes
          const ax = -220 * focus.recoilX - 18 * focus.recoilVx;
          const ay = -220 * focus.recoilY - 18 * focus.recoilVy;
          focus.recoilVx += ax * dtSec;
          focus.recoilVy += ay * dtSec;
          focus.recoilX = clamp(focus.recoilX + focus.recoilVx * dtSec, -44, 44);
          focus.recoilY = clamp(focus.recoilY + focus.recoilVy * dtSec, -44, 44);

          const targetX = this.width * 0.5 + focus.recoilX;
          const targetY = this.height * 0.48 + focus.recoilY;
          const pull = 1 - Math.exp(-10 * dtSec);
          g.x += (targetX - g.x) * pull;
          g.y += (targetY - g.y) * pull;
          focus.hitPop = Math.max(0, focus.hitPop - dtSec * 8);
          g.visualScale = 1.24 + focus.hitPop * 0.055;
          g.rotX += g.vrX * dtSec;
          g.rotY += g.vrY * dtSec;
          g.rotZ += g.vrZ * dtSec;
          const damp = Math.pow(0.14, dtSec);
          g.vrX *= damp;
          g.vrY *= damp;
          g.vrZ *= damp;

          focus.remainingSec -= dtSec;
          if (focus.remainingSec <= 0) {
            this.shatterFocusedGeode(g, focus, nowMs);
          }
        }
      } else {
        this.elapsedPlaySec += simDt;

        if (this.activePower) {
          this.activePower.remainingSec -= dtSec;
          if (this.activePower.remainingSec <= 0) {
            this.activePower = null;
          }
        }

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

          // Spawn a closed geode when cooldown elapses and no bombs/powers/geodes are active
          if (this.mode === 'classic') {
            const geodeCtx = {
              elapsedSec: this.elapsedPlaySec,
              sample: stageAt(this.elapsedPlaySec),
              lives: this.lives,
              maxLives: this.maxLives,
              powerActive: Boolean(this.activePower),
              geodeInFlight: this.geodes.length > 0,
              bombInFlight: this.entities.some((e) => e.kind === 'bomb'),
              peakClearedClean: this.peakClearedClean,
              recentCombo4: this.elapsedPlaySec - this.lastCombo4AtSec <= 10,
            };
            if (this.geodeDirector.shouldSpawn(geodeCtx)) {
              const kind = this.geodeDirector.pickKind(geodeCtx);
              const power = kind === 'geode_relic' ? this.geodeDirector.pickPower(geodeCtx) : undefined;
              this.spawnGeode(kind, power);
              this.peakClearedClean = false;
            }
          } else if (
            !this.activePower &&
            this.geodes.length === 0 &&
            this.elapsedPlaySec >= this.nextGeodeAtSec &&
            !this.entities.some((e) => e.kind === 'bomb')
          ) {
            this.spawnGeode();
            this.nextGeodeAtSec = this.elapsedPlaySec + 16 + Math.random() * 7;
          }

          this.waveTimerSec -= simDt;
          if (this.waveTimerSec <= 0 && this.pendingLaunches.length === 0) {
            this.scheduleNextWave();
          }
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
      e.vy += gravity * (e.gravityScale ?? 1) * simDt;
      e.rotX += e.vrX * simDt;
      e.rotY += e.vrY * simDt;
      e.rotZ += e.vrZ * simDt;

      if (e.x > e.radius * 0.2 && e.x < this.width - e.radius * 0.2 && e.y < this.height - e.radius * 0.4) {
        e.enteredScreen = true;
      }

      if (e.y > this.height + e.radius * 2.2 && e.vy > 0) {
        if (this.phase === 'playing' && this.mode === 'classic' && e.kind !== 'bomb' && !e.isBonusFruit && e.enteredScreen) {
          this.lives = Math.max(0, this.lives - 1);
          this.events.push({ type: 'lifeLost', lives: this.lives });
          if (this.stageIndex > 0) {
            this.missesByStage[this.stageIndex - 1] = (this.missesByStage[this.stageIndex - 1] ?? 0) + 1;
          }
          if (this.lives <= 0) this.deathCause = 'misses';
          this.sound.playMiss();
          const missIntensity = this.lives <= 0 ? 1.0 : this.lives === 1 ? 0.8 : 0.55;
          this.callbacks.onFeedback(FEEDBACK_MISS, missIntensity, this.lives, 0);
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
      // Update non-focused flying geodes (never deduct lives if missed)
      if (!this.focusState && this.geodes.length > 0) {
        const remainingGeodes: GeodeEntity[] = [];
        for (const g of this.geodes) {
          g.x += g.vx * simDt;
          g.y += g.vy * simDt;
          g.vy += gravity * GEODE_GRAVITY_FACTOR * simDt;
          g.rotX += g.vrX * simDt;
          g.rotY += g.vrY * simDt;
          g.rotZ += g.vrZ * simDt;
          if (g.x > g.radius * 0.2 && g.x < this.width - g.radius * 0.2 && g.y < this.height - g.radius * 0.4) {
            g.enteredScreen = true;
          }
          if (g.y > this.height + g.radius * 2.4 && g.vy > 0) continue;
          remainingGeodes.push(g);
        }
        this.geodes = remainingGeodes;
      }

      // Update exploding basalt shell plates
      if (this.shellPlates.length > 0) {
        const remainingPlates: ShellPlateShard[] = [];
        for (const p of this.shellPlates) {
          p.x += p.vx * simDt;
          p.y += p.vy * simDt;
          p.z += p.vz * simDt;
          p.vy += gravity * 0.85 * simDt;
          p.rotX += p.vrX * simDt;
          p.rotY += p.vrY * simDt;
          p.rotZ += p.vrZ * simDt;
          p.life -= simDt;
          if (p.life > 0 && p.y < this.height + 220) {
            remainingPlates.push(p);
          }
        }
        this.shellPlates = remainingPlates;
      }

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

    if (!isPaused && this.banner) {
      this.banner.life -= dtSec;
      if (this.banner.life <= 0) {
        this.banner = null;
      }
    }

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

    const focusedGeode = this.focusState
      ? this.geodes.find((it) => it.id === this.focusState?.geodeId) ?? null
      : null;
    const focusSnapshot: GeodeFocusSnapshot | null =
      this.focusState && focusedGeode
        ? {
            geodeId: focusedGeode.id,
            kind: this.focusState.kind,
            x: focusedGeode.x,
            y: focusedGeode.y,
            radius: focusedGeode.radius * focusedGeode.visualScale,
            color: focusedGeode.color,
            hits: this.focusState.hits,
            swarmCount: this.focusState.swarmCount,
            hitPop: this.focusState.hitPop,
            remainingSec: Math.max(0, this.focusState.remainingSec),
            durationSec: this.focusState.durationSec,
          }
        : null;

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
      geodes: this.geodes,
      shellPlates: this.shellPlates,
      accentLightColor: focusedGeode?.hex3d ?? this.activePower?.hex3d ?? 0x7b5cff,
      focus: focusSnapshot,
      activePower: this.activePower ? { ...this.activePower } : null,
      banner: this.banner ? { ...this.banner } : null,
      wideBladeActive: this.activePower?.kind === 'wide_blade',
    };
  }
}
