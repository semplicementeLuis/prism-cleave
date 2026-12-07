export type GameMode = 'classic' | 'zen';
export type GamePhase = 'menu' | 'playing' | 'paused' | 'gameover' | 'lab';

export type FruitKind =
  | 'watermelon'
  | 'banana'
  | 'orange'
  | 'pomegranate'
  | 'bomb';

export type PacingPhase = 'breather' | 'build' | 'peak' | 'climax';

export interface FruitSpec {
  kind: FruitKind;
  label: string;
  baseRadius: number; // fraction of min(w,h)
  crystalPrimary: string;
  crystalCore: string;
  sparkColor: string;
  points: number;
}

export const FRUIT_SPECS: Record<FruitKind, FruitSpec> = {
  watermelon: {
    kind: 'watermelon',
    label: 'Anguria',
    baseRadius: 0.072,
    crystalPrimary: '#34f599',
    crystalCore: '#ff2e58',
    sparkColor: '#6ee7b7',
    points: 1,
  },
  banana: {
    kind: 'banana',
    label: 'Banana',
    baseRadius: 0.066,
    crystalPrimary: '#facc15',
    crystalCore: '#fef08a',
    sparkColor: '#fde047',
    points: 1,
  },
  orange: {
    kind: 'orange',
    label: 'Arancia',
    baseRadius: 0.06,
    crystalPrimary: '#fb923c',
    crystalCore: '#fdba74',
    sparkColor: '#fed7aa',
    points: 1,
  },
  pomegranate: {
    kind: 'pomegranate',
    label: 'Melograno',
    baseRadius: 0.064,
    crystalPrimary: '#f43f5e',
    crystalCore: '#ff4d8d',
    sparkColor: '#fda4af',
    points: 2,
  },
  bomb: {
    kind: 'bomb',
    label: 'Bomba',
    baseRadius: 0.056,
    crystalPrimary: '#ef4444',
    crystalCore: '#ff2200',
    sparkColor: '#fb923c',
    points: 0,
  },
};

export const PLAYABLE_FRUITS: FruitKind[] = [
  'watermelon',
  'banana',
  'orange',
  'pomegranate',
];

export type MenuAction =
  | 'start_classic'
  | 'start_zen'
  | 'open_leaderboard'
  | 'open_lab'
  | 'resume'
  | 'retry'
  | 'back_menu';

/**
 * Shared geometry of the carved-stone mode/action cards, used by both the
 * engine (hover zone + anchor placement) and the renderer (drawing).
 */
export function menuCardMetrics(cardW: number, radius: number): {
  cardW: number;
  cardH: number;
  /** distance from card top edge to the fruit centre */
  fruitOffset: number;
} {
  const cardH = Math.max(cardW * 1.3, radius * 5.4);
  return { cardW, cardH, fruitOffset: cardH * 0.36 };
}

export interface MenuCardRect { x: number; y: number; w: number; h: number; appear: number }

/**
 * Where a carved card is drawn this frame (unshaken screen px), including its staggered rise-in.
 * Shared by the 2D card painter and the 3D/overlay layers that must stay behind the cards.
 * Null for entities that are not cards or have not appeared yet.
 */
export function menuCardRect(entity: FruitEntity, nowMs: number, viewportW: number): MenuCardRect | null {
  if (!entity.menuAction || !entity.menuCardWidth) return null;
  const ax = entity.anchorX ?? entity.x;
  const ay = entity.anchorY ?? entity.y;
  const { cardW: w, cardH: h, fruitOffset } = menuCardMetrics(entity.menuCardWidth, entity.radius);
  const delay = (ax / Math.max(1, viewportW)) * 160;
  const k = Math.max(0, Math.min(1, (nowMs - entity.spawnedAtMs - delay) / 560));
  const appear = 1 - Math.pow(1 - k, 3);
  if (appear <= 0.001) return null;
  return { x: ax - w * 0.5, y: ay - fruitOffset + (1 - appear) * 16, w, h, appear };
}

export interface FruitEntity {
  id: number;
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** Full 3D Euler orientation & angular velocity */
  rotX: number;
  rotY: number;
  rotZ: number;
  vrX: number;
  vrY: number;
  vrZ: number;
  spawnedAtMs: number;
  enteredScreen: boolean;
  /** Optional menu/floating crystal orb behavior */
  menuAction?: MenuAction;
  menuTitle?: string;
  menuSubtitle?: string;
  menuRingColor?: string;
  menuBadge?: string;
  menuIsSecondary?: boolean;
  menuCardWidth?: number;
  hoverAmount?: number;
  anchorX?: number;
  anchorY?: number;
}

export interface CrystalShard {
  id: number;
  kind: FruitKind;
  variant: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  vrX: number;
  vrY: number;
  vrZ: number;
  scale: number;
  life: number;
  maxLife: number;
}

export interface ShatterRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  angle: number;
  life: number;
  maxLife: number;
}

export interface JuiceParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  highlight: string;
  particleKind: 'spark' | 'shard_dust';
  life: number;
  maxLife: number;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  timeMs: number;
  slashing: boolean;
  speed: number;
}

export interface SlashFlash {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface LabTarget {
  id: number;
  x: number;
  y: number;
  radius: number;
  spawnedAtMs: number;
}

export interface GameHudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  score: number;
  bestClassic: number;
  bestZen: number;
  lives: number;
  maxLives: number;
  timeLeftSec: number;
  maxCombo: number;
  fruitsSliced: number;
  labHits: number;
  pacingPhase?: PacingPhase;
}

export type WorldEvent =
  | { type: 'slice'; x: number; y: number; color: string; points: number }
  | { type: 'lifeLost'; lives: number }
  | { type: 'bomb'; x: number; y: number }
  | { type: 'cardSliced'; id: number; x: number; y: number; dirX: number; dirY: number };
