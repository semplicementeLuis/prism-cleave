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
  return { cardW, cardH, fruitOffset: cardH * CARD_FRUIT_FRAC };
}

/** Fruit centre (= geode cavity centre) as a fraction of the card height from its top edge. */
export const CARD_FRUIT_FRAC = 0.36;
/** Drawing-only hover zoom of a geode card (scale 1 + 0.03 · hoverAmount, about the cavity centre). */
export const CARD_HOVER_SCALE = 0.03;
/** Drawing-only margin covering a card's float (≤ 3 px, ±0.6°) and its damped pointer parallax. */
export const CARD_DRAW_PAD = 6;
/** Card appear fade under prefers-reduced-motion (no rise). */
export const REDUCED_CARD_FADE_MS = 180;

export interface MenuCardRect { x: number; y: number; w: number; h: number; appear: number }

/**
 * Where a carved card is drawn this frame (unshaken screen px), including its staggered rise-in.
 * Shared by the 2D card painter and the 3D/overlay layers that must stay behind the cards.
 * Null for entities that are not cards or have not appeared yet.
 */
export function menuCardRect(entity: FruitEntity, nowMs: number, viewportW: number, motion = 1): MenuCardRect | null {
  if (!entity.menuAction || !entity.menuCardWidth) return null;
  const ax = entity.anchorX ?? entity.x;
  const ay = entity.anchorY ?? entity.y;
  const { cardW: w, cardH: h, fruitOffset } = menuCardMetrics(entity.menuCardWidth, entity.radius);
  if (motion <= 0) {
    // reduced motion: no stagger, no rise, a plain fade of REDUCED_CARD_FADE_MS
    const a = Math.max(0, Math.min(1, (nowMs - entity.spawnedAtMs) / REDUCED_CARD_FADE_MS));
    return a <= 0.001 ? null : { x: ax - w * 0.5, y: ay - fruitOffset, w, h, appear: a };
  }
  const delay = (ax / Math.max(1, viewportW)) * 160;
  const k = Math.max(0, Math.min(1, (nowMs - entity.spawnedAtMs - delay) / 560));
  const appear = 1 - Math.pow(1 - k, 3);
  if (appear <= 0.001) return null;
  return { x: ax - w * 0.5, y: ay - fruitOffset + (1 - appear) * 16, w, h, appear };
}

/**
 * Everything a geode card may paint this frame: its rect at full hover zoom plus the float margin.
 * The pause layering (2D clip + 3D depth occluders) uses this so frozen fruit never cross a card.
 */
export function menuCardFootprint(r: MenuCardRect): MenuCardRect {
  const s = 1 + CARD_HOVER_SCALE;
  const cx = r.x + r.w * 0.5;
  const cy = r.y + r.h * CARD_FRUIT_FRAC;
  return {
    x: cx - r.w * 0.5 * s - CARD_DRAW_PAD,
    y: cy - r.h * CARD_FRUIT_FRAC * s - CARD_DRAW_PAD,
    w: r.w * s + CARD_DRAW_PAD * 2,
    h: r.h * s + CARD_DRAW_PAD * 2,
    appear: r.appear,
  };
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
  /** Menu only: where the DOM "Classifica" plaque goes (CSS px top, scale), derived from the card layout. */
  plaque?: { top: number; scale: number };
}

export type WorldEvent =
  | { type: 'slice'; x: number; y: number; color: string; points: number }
  | { type: 'lifeLost'; lives: number }
  | { type: 'bomb'; x: number; y: number }
  | { type: 'cardSliced'; id: number; x: number; y: number; dirX: number; dirY: number };
