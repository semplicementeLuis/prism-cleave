export type GameMode = 'classic' | 'zen';
export type GamePhase = 'menu' | 'playing' | 'paused' | 'gameover' | 'lab';

export type FruitKind =
  | 'watermelon'
  | 'banana'
  | 'orange'
  | 'pomegranate'
  | 'strawberry'
  | 'pineapple'
  | 'grapes'
  | 'kiwi'
  | 'pear'
  | 'dragonfruit'
  | 'plum'
  | 'lemon'
  | 'bomb';

export type PacingPhase = 'breather' | 'build' | 'peak' | 'climax';

export interface FruitMaterial3D {
  outer: number;
  core: number;
  emissive: number;
  accent?: number;
  accentEmissive?: number;
}

export interface FruitSpec {
  kind: FruitKind;
  label: string;
  baseRadius: number; // fraction of min(w,h)
  crystalPrimary: string;
  crystalCore: string;
  sparkColor: string;
  points: number;
  scaleBoost: number;
  hitRadiusScale: number;
  spawnWeight: number;
  material3d: FruitMaterial3D;
}

export const FRUIT_SPECS: Record<FruitKind, FruitSpec> = {
  watermelon: {
    kind: 'watermelon',
    label: 'Watermelon',
    baseRadius: 0.072,
    crystalPrimary: '#34f599',
    crystalCore: '#ff2e58',
    sparkColor: '#6ee7b7',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0x00b850, core: 0xe60038, emissive: 0x007a32 },
  },
  banana: {
    kind: 'banana',
    label: 'Banana',
    baseRadius: 0.066,
    crystalPrimary: '#facc15',
    crystalCore: '#fef08a',
    sparkColor: '#fde047',
    points: 1,
    scaleBoost: 1.18,
    hitRadiusScale: 0.94,
    spawnWeight: 1.0,
    material3d: { outer: 0xffaa00, core: 0xffcc00, emissive: 0xc26d00 },
  },
  orange: {
    kind: 'orange',
    label: 'Orange',
    baseRadius: 0.06,
    crystalPrimary: '#fb923c',
    crystalCore: '#fdba74',
    sparkColor: '#fed7aa',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0xff4800, core: 0xff6b00, emissive: 0xc22b00, accent: 0x00b84c, accentEmissive: 0x006628 },
  },
  pomegranate: {
    kind: 'pomegranate',
    label: 'Pomegranate',
    baseRadius: 0.064,
    crystalPrimary: '#f43f5e',
    crystalCore: '#ff4d8d',
    sparkColor: '#fda4af',
    points: 2,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 0.65,
    material3d: { outer: 0xd90036, core: 0xff004c, emissive: 0x8f0024 },
  },
  strawberry: {
    kind: 'strawberry',
    label: 'Strawberry',
    baseRadius: 0.053,
    crystalPrimary: '#ff1e4d',
    crystalCore: '#ff85a1',
    sparkColor: '#fda4af',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0xff1244, core: 0xff6b95, emissive: 0xa80028, accent: 0x10d864, accentEmissive: 0x067032 },
  },
  pineapple: {
    kind: 'pineapple',
    label: 'Pineapple',
    baseRadius: 0.07,
    crystalPrimary: '#eab308',
    crystalCore: '#fef08a',
    sparkColor: '#fde047',
    points: 2,
    scaleBoost: 1.12,
    hitRadiusScale: 0.98,
    spawnWeight: 0.65,
    material3d: { outer: 0xf59e0b, core: 0xfde047, emissive: 0xb45309, accent: 0x10d498, accentEmissive: 0x047857 },
  },
  grapes: {
    kind: 'grapes',
    label: 'Grapes',
    baseRadius: 0.064,
    crystalPrimary: '#9333ea',
    crystalCore: '#d8b4fe',
    sparkColor: '#c084fc',
    points: 1,
    scaleBoost: 1.12,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0x8b2cf5, core: 0xc084fc, emissive: 0x581c87, accent: 0x16d468, accentEmissive: 0x0a7038 },
  },
  kiwi: {
    kind: 'kiwi',
    label: 'Kiwi',
    baseRadius: 0.056,
    crystalPrimary: '#84ff2b',
    crystalCore: '#bef264',
    sparkColor: '#a3e635',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0x7a8a24, core: 0x70ff14, emissive: 0x3b4d0c, accent: 0x5c3c18, accentEmissive: 0x2a1a08 },
  },
  pear: {
    kind: 'pear',
    label: 'Pear',
    baseRadius: 0.061,
    crystalPrimary: '#a3e635',
    crystalCore: '#ecfccb',
    sparkColor: '#bef264',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0x8ae61c, core: 0xd9ff9e, emissive: 0x4d8a08, accent: 0x14c85c, accentEmissive: 0x086e30 },
  },
  dragonfruit: {
    kind: 'dragonfruit',
    label: 'Dragonfruit',
    baseRadius: 0.066,
    crystalPrimary: '#ec4899',
    crystalCore: '#f8fafc',
    sparkColor: '#f472b6',
    points: 2,
    scaleBoost: 1.1,
    hitRadiusScale: 0.98,
    spawnWeight: 0.65,
    material3d: { outer: 0xf41684, core: 0xf1f5ff, emissive: 0x9d0b54, accent: 0x70ff24, accentEmissive: 0x389e0a },
  },
  plum: {
    kind: 'plum',
    label: 'Plum',
    baseRadius: 0.057,
    crystalPrimary: '#3b82f6',
    crystalCore: '#93c5fd',
    sparkColor: '#60a5fa',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0x2563eb, core: 0x7dd3fc, emissive: 0x1e3a8a, accent: 0x14d468, accentEmissive: 0x0a7038 },
  },
  lemon: {
    kind: 'lemon',
    label: 'Lemon',
    baseRadius: 0.055,
    crystalPrimary: '#fde047',
    crystalCore: '#fef9c3',
    sparkColor: '#fef08a',
    points: 1,
    scaleBoost: 1.08,
    hitRadiusScale: 0.98,
    spawnWeight: 1.0,
    material3d: { outer: 0xffeb14, core: 0xfff89e, emissive: 0xb89600 },
  },
  bomb: {
    kind: 'bomb',
    label: 'Bomb',
    baseRadius: 0.056,
    crystalPrimary: '#ef4444',
    crystalCore: '#ff2200',
    sparkColor: '#fb923c',
    points: 0,
    scaleBoost: 1.08,
    hitRadiusScale: 0.78,
    spawnWeight: 0,
    material3d: { outer: 0x14110f, core: 0x2a1206, emissive: 0xff8a3d },
  },
};

export const PLAYABLE_FRUITS: FruitKind[] = [
  'watermelon',
  'banana',
  'orange',
  'pomegranate',
  'strawberry',
  'pineapple',
  'grapes',
  'kiwi',
  'pear',
  'dragonfruit',
  'plum',
  'lemon',
];

export type GeodeKind = 'geode_frenzy' | 'geode_swarm' | 'geode_relic';

export type FrenzyCoreVariant = 0 | 1 | 2;

export type RelicPowerKind =
  | 'slow_mo'
  | 'frenzy'
  | 'double_points'
  | 'reset_lives'
  | 'time_bonus'
  | 'wide_blade'
  | 'combo_extend';

export interface GeodeColorTheme {
  id: string;
  label: string;
  primary: string;
  core: string;
  hex3d: number;
  core3d: number;
}

export const GEODE_FRENZY_THEMES: readonly GeodeColorTheme[] = [
  { id: 'ruby', label: 'Crimson Ruby', primary: '#ff2a6d', core: '#ff7aa8', hex3d: 0xff2a6d, core3d: 0xff6b9d },
  { id: 'amethyst', label: 'Imperial Amethyst', primary: '#b967ff', core: '#e5b8ff', hex3d: 0xb967ff, core3d: 0xdca8ff },
  { id: 'sapphire', label: 'Astral Sapphire', primary: '#38bdf8', core: '#bae6fd', hex3d: 0x38bdf8, core3d: 0x7dd3fc },
  { id: 'topaz', label: 'Solar Topaz', primary: '#fbbf24', core: '#fef08a', hex3d: 0xfbbf24, core3d: 0xfde047 },
];

export interface RelicPowerSpec {
  kind: RelicPowerKind;
  label: string;
  hudLabel: string;
  color: string;
  hex3d: number;
  durationSec: number;
  modes: readonly GameMode[];
}

export const RELIC_POWER_SPECS: Record<RelicPowerKind, RelicPowerSpec> = {
  slow_mo: {
    kind: 'slow_mo',
    label: 'Chrono-Stasis',
    hudLabel: 'CHRONO-STASIS',
    color: '#38bdf8',
    hex3d: 0x38bdf8,
    durationSec: 7,
    modes: ['classic', 'zen'],
  },
  frenzy: {
    kind: 'frenzy',
    label: 'Frenzy',
    hudLabel: 'FRENZY',
    color: '#fbbf24',
    hex3d: 0xfbbf24,
    durationSec: 8,
    modes: ['classic', 'zen'],
  },
  double_points: {
    kind: 'double_points',
    label: 'Resonance ×2',
    hudLabel: '2× POINTS',
    color: '#e879f9',
    hex3d: 0xe879f9,
    durationSec: 9,
    modes: ['classic', 'zen'],
  },
  reset_lives: {
    kind: 'reset_lives',
    label: 'Prism Rebirth',
    hudLabel: 'LIVES RESET',
    color: '#2fe0a0',
    hex3d: 0x2fe0a0,
    durationSec: 0,
    modes: ['classic'],
  },
  time_bonus: {
    kind: 'time_bonus',
    label: 'Time Dilation +8s',
    hudLabel: '+8s TIME',
    color: '#2dd4bf',
    hex3d: 0x2dd4bf,
    durationSec: 0,
    modes: ['zen'],
  },
  wide_blade: {
    kind: 'wide_blade',
    label: 'Prismatic Blade',
    hudLabel: 'WIDE BLADE',
    color: '#7dd3fc',
    hex3d: 0x7dd3fc,
    durationSec: 8,
    modes: ['classic', 'zen'],
  },
  combo_extend: {
    kind: 'combo_extend',
    label: 'Crystal Chain',
    hudLabel: 'COMBO CHAIN',
    color: '#fb7185',
    hex3d: 0xfb7185,
    durationSec: 9,
    modes: ['classic', 'zen'],
  },
};

export const GEODE_KINDS: readonly GeodeKind[] = ['geode_frenzy', 'geode_swarm', 'geode_relic'];

export interface GeodeEntity {
  id: number;
  kind: GeodeKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  vrX: number;
  vrY: number;
  vrZ: number;
  spawnedAtMs: number;
  enteredScreen: boolean;
  /** 0..1 luminous crack intensity (ramps during multi-slice focus) */
  crackGlow: number;
  /** True once outer basalt shell plates have blasted off (shows ONLY inner crystals) */
  shellHidden: boolean;
  /** 6-bit mask of plates 0..5 already chipped off during Focus Mode */
  brokenPlatesMask: number;
  /** Visual scale multiplier (e.g. 1.24 during Focus Mode) */
  visualScale: number;
  /** Color hex (#rrggbb) and 3D numeric color for veins & inner crystals */
  color: string;
  hex3d: number;
  /** Inner crystal geometry variant for geode_frenzy (0=Spires, 1=Starburst, 2=Cathedral) */
  coreVariant: FrenzyCoreVariant;
  /** Assigned power for geode_relic */
  relicPower?: RelicPowerKind;
}

export interface ShellPlateShard {
  id: number;
  geodeKind: GeodeKind;
  plateIndex: number; // 0..5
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

export interface ActivePowerState {
  kind: RelicPowerKind;
  label: string;
  hudLabel: string;
  color: string;
  hex3d: number;
  remainingSec: number;
  durationSec: number;
}

export interface GeodeFocusSnapshot {
  geodeId: number;
  kind: 'geode_frenzy' | 'geode_swarm';
  x: number;
  y: number;
  radius: number;
  color: string;
  hits: number;
  swarmCount: number;
  hitPop: number;
  remainingSec: number;
  durationSec: number;
}

export interface BonusBanner {
  headline: string;
  detail: string;
  color: string;
  life: number;
  maxLife: number;
}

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
 * Where a carved card is drawn this frame (unshaken screen px).
 * Shared by the 2D card painter and the 3D/overlay layers that must stay behind the cards.
 * Null for entities that are not cards.
 */
export function menuCardRect(entity: FruitEntity, _nowMs: number, _viewportW: number, _motion = 1): MenuCardRect | null {
  if (!entity.menuAction || !entity.menuCardWidth) return null;
  const ax = entity.anchorX ?? entity.x;
  const ay = entity.anchorY ?? entity.y;
  const { cardW: w, cardH: h, fruitOffset } = menuCardMetrics(entity.menuCardWidth, entity.radius);
  return { x: ax - w * 0.5, y: ay - fruitOffset, w, h, appear: 1 };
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
  /** Bonus fruits launched by geode_swarm never deduct lives on drop */
  isBonusFruit?: boolean;
  /** Gravity multiplier from the classic stage speed (speed²); undefined = 1 */
  gravityScale?: number;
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
  geodeKind?: GeodeKind;
  isRockShard?: boolean;
  tintHex?: number;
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
  /** Classic ladder stage (1-based); 0 or undefined outside Classic */
  stageIndex?: number;
  stageName?: string;
  bestStageClassic?: number;
  deathCause?: 'bomb' | 'misses' | null;
  /** True after a Classic game over that beat the previous best stage */
  newStageRecord?: boolean;
}

/** Colour of the combo-bonus `slice` event (a light, not a fruit). */
export const COMBO_SLICE_COLOR = '#e4d8ff';

export type WorldEvent =
  | { type: 'slice'; x: number; y: number; color: string; points: number }
  | { type: 'lifeLost'; lives: number }
  | { type: 'livesRestored'; lives: number }
  | { type: 'bomb'; x: number; y: number }
  | { type: 'cardSliced'; id: number; x: number; y: number; dirX: number; dirY: number };
