/**
 * Classic-mode difficulty ladder: 10 timed stages plus an endless "Abisso".
 * Each stage unlocks one novelty; inside a stage the pacing is build → peak → breather.
 * Pure data + sampling, no randomness. See docs/superpowers/specs/2026-12-09-classic-difficulty-ladder-design.md
 */

export type LaunchOrigin = 'bottom_center' | 'bottom_wide' | 'sides' | 'corner_diagonal' | 'cross' | 'top_drop';

export type StageNovelty =
  | { kind: 'origin'; origin: LaunchOrigin }
  | { kind: 'mechanic'; mechanic: 'first_bomb' | 'double_waves' | 'speed' | 'pressure' | 'everything' };

export interface StageDef {
  /** 1-based; 11 = Abisso */
  index: number;
  name: string;
  startSec: number;
  novelty: StageNovelty;
  /** Origins enabled in this stage (cumulative) */
  origins: LaunchOrigin[];
  /** Entry, exit average fruits per second */
  fruitRate: [number, number];
  /** Min, max fruits per wave */
  waveSize: [number, number];
  /** Entry, exit flight-speed multiplier (flight time = 1/k) */
  speed: [number, number];
  /** Apex height band as fractions of H: highest apex, lowest apex */
  apexBand: [number, number];
  /** Entry, exit share of bombs over all launched objects */
  bombShare: [number, number];
  /** Multiplier of the bomb↔fruit safety distance (1 = today's) */
  bombClearance: number;
  /** Entry, exit chance that a wave is doubled with a second formation */
  doubleWaveChance: [number, number];
  maxOnScreen: number;
  allowBombSplit: boolean;
}

export type ArcPhase = 'build' | 'peak' | 'breather';

export interface StageSample {
  stage: StageDef;
  /** 0..1 position inside the stage (inside the 30 s block in the Abisso) */
  u: number;
  secIntoStage: number;
  /** Abisso block number (0 before the Abisso) */
  block: number;
  arc: ArcPhase;
  /** Already multiplied by the arc */
  fruitRate: number;
  speed: number;
  /** 0 when arc === 'breather' */
  bombShare: number;
  /** 0 when arc === 'breather' */
  doubleWaveChance: number;
  /** In a breather: [min, min] */
  waveSize: [number, number];
}

export const ABYSS_STEP_SEC = 30;
const ABYSS_RATE_CAP = 5.5;
const ABYSS_SPEED_CAP = 1.35;
const BUILD_END = 0.55;
const PEAK_END = 0.8;
const WALL_MIN_BREATHER_SEC = 5;

const BC: LaunchOrigin[] = ['bottom_center'];
const BW: LaunchOrigin[] = [...BC, 'bottom_wide'];
const SD: LaunchOrigin[] = [...BW, 'sides'];
const CD: LaunchOrigin[] = [...SD, 'corner_diagonal'];
const CR: LaunchOrigin[] = [...CD, 'cross'];
const TD: LaunchOrigin[] = [...CR, 'top_drop'];

export const STAGES: readonly StageDef[] = [
  {
    index: 1, name: 'Risveglio', startSec: 0,
    novelty: { kind: 'origin', origin: 'bottom_center' }, origins: BC,
    fruitRate: [1.0, 1.3], waveSize: [1, 2], speed: [0.92, 0.92], apexBand: [0.2, 0.32],
    bombShare: [0, 0], bombClearance: 1, doubleWaveChance: [0, 0], maxOnScreen: 5, allowBombSplit: false,
  },
  {
    index: 2, name: 'Ampiezza', startSec: 22,
    novelty: { kind: 'origin', origin: 'bottom_wide' }, origins: BW,
    fruitRate: [1.4, 1.7], waveSize: [2, 3], speed: [0.95, 0.95], apexBand: [0.2, 0.32],
    bombShare: [0, 0.08], bombClearance: 1.2, doubleWaveChance: [0, 0], maxOnScreen: 6, allowBombSplit: false,
  },
  {
    index: 3, name: 'Fianchi', startSec: 48,
    novelty: { kind: 'origin', origin: 'sides' }, origins: SD,
    fruitRate: [1.8, 2.1], waveSize: [2, 4], speed: [0.98, 0.98], apexBand: [0.2, 0.32],
    bombShare: [0.08, 0.08], bombClearance: 1.1, doubleWaveChance: [0, 0.1], maxOnScreen: 7, allowBombSplit: false,
  },
  {
    index: 4, name: 'Diagonali', startSec: 78,
    novelty: { kind: 'origin', origin: 'corner_diagonal' }, origins: CD,
    fruitRate: [2.2, 2.5], waveSize: [3, 4], speed: [1.0, 1.0], apexBand: [0.19, 0.34],
    bombShare: [0.1, 0.1], bombClearance: 1, doubleWaveChance: [0.15, 0.2], maxOnScreen: 8, allowBombSplit: false,
  },
  {
    index: 5, name: 'Muro 1', startSec: 110,
    novelty: { kind: 'mechanic', mechanic: 'double_waves' }, origins: CD,
    fruitRate: [2.9, 3.4], waveSize: [3, 6], speed: [1.04, 1.04], apexBand: [0.18, 0.36],
    bombShare: [0.14, 0.14], bombClearance: 1, doubleWaveChance: [0.55, 0.55], maxOnScreen: 12, allowBombSplit: true,
  },
  {
    index: 6, name: 'Accelerazione', startSec: 142,
    novelty: { kind: 'mechanic', mechanic: 'speed' }, origins: CD,
    fruitRate: [3.0, 3.2], waveSize: [3, 5], speed: [1.04, 1.12], apexBand: [0.17, 0.4],
    bombShare: [0.14, 0.14], bombClearance: 1, doubleWaveChance: [0.35, 0.35], maxOnScreen: 10, allowBombSplit: true,
  },
  {
    index: 7, name: 'Incrocio', startSec: 175,
    novelty: { kind: 'origin', origin: 'cross' }, origins: CR,
    fruitRate: [3.2, 3.5], waveSize: [4, 6], speed: [1.13, 1.13], apexBand: [0.16, 0.42],
    bombShare: [0.18, 0.18], bombClearance: 1, doubleWaveChance: [0.4, 0.4], maxOnScreen: 11, allowBombSplit: true,
  },
  {
    index: 8, name: 'Pressione', startSec: 208,
    novelty: { kind: 'mechanic', mechanic: 'pressure' }, origins: CR,
    fruitRate: [3.5, 3.8], waveSize: [4, 6], speed: [1.15, 1.15], apexBand: [0.15, 0.44],
    bombShare: [0.18, 0.18], bombClearance: 1, doubleWaveChance: [0.55, 0.55], maxOnScreen: 12, allowBombSplit: true,
  },
  {
    index: 9, name: 'Precisione', startSec: 242,
    novelty: { kind: 'origin', origin: 'top_drop' }, origins: TD,
    fruitRate: [3.6, 3.9], waveSize: [4, 6], speed: [1.17, 1.17], apexBand: [0.14, 0.46],
    bombShare: [0.2, 0.2], bombClearance: 0.85, doubleWaveChance: [0.5, 0.5], maxOnScreen: 12, allowBombSplit: true,
  },
  {
    index: 10, name: 'Muro 2', startSec: 275,
    novelty: { kind: 'mechanic', mechanic: 'everything' }, origins: TD,
    fruitRate: [4.0, 4.5], waveSize: [5, 7], speed: [1.22, 1.22], apexBand: [0.14, 0.46],
    bombShare: [0.2, 0.2], bombClearance: 0.85, doubleWaveChance: [0.65, 0.65], maxOnScreen: 14, allowBombSplit: true,
  },
  {
    index: 11, name: 'Abisso', startSec: 310,
    novelty: { kind: 'mechanic', mechanic: 'everything' }, origins: TD,
    fruitRate: [4.5, 4.5], waveSize: [5, 8], speed: [1.22, 1.22], apexBand: [0.14, 0.46],
    bombShare: [0.22, 0.22], bombClearance: 0.85, doubleWaveChance: [0.7, 0.7], maxOnScreen: 16, allowBombSplit: true,
  },
];

const WALL_NAMES = new Set(['Muro 1', 'Muro 2']);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function arcPhaseAt(u: number, breatherStart = PEAK_END): ArcPhase {
  if (u < BUILD_END) return 'build';
  if (u < breatherStart) return 'peak';
  return 'breather';
}

function arcMultiplier(arc: ArcPhase, u: number): number {
  if (arc === 'build') return lerp(0.85, 1.1, Math.min(1, u / BUILD_END));
  if (arc === 'peak') return 1.25;
  return 0.55;
}

export function stageAt(elapsedSec: number): StageSample {
  const t = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  let idx = 0;
  for (let i = 0; i < STAGES.length; i++) if (t >= STAGES[i].startSec) idx = i;
  const stage = STAGES[idx];

  let u: number;
  let secIntoStage: number;
  let block = 0;
  let duration: number;
  let baseRate: number;
  let speed: number;

  if (stage.index === 11) {
    const since = t - stage.startSec;
    block = Math.floor(since / ABYSS_STEP_SEC);
    secIntoStage = since - block * ABYSS_STEP_SEC;
    duration = ABYSS_STEP_SEC;
    u = secIntoStage / duration;
    baseRate = Math.min(ABYSS_RATE_CAP, stage.fruitRate[0] * Math.pow(1.04, block));
    speed = Math.min(ABYSS_SPEED_CAP, stage.speed[0] * Math.pow(1.015, block));
  } else {
    duration = STAGES[idx + 1].startSec - stage.startSec;
    secIntoStage = t - stage.startSec;
    u = secIntoStage / duration;
    baseRate = lerp(stage.fruitRate[0], stage.fruitRate[1], u);
    speed = lerp(stage.speed[0], stage.speed[1], u);
  }

  const breatherStart = WALL_NAMES.has(stage.name)
    ? Math.min(PEAK_END, 1 - WALL_MIN_BREATHER_SEC / duration)
    : PEAK_END;
  const arc = arcPhaseAt(u, breatherStart);
  const breathing = arc === 'breather';

  return {
    stage,
    u,
    secIntoStage,
    block,
    arc,
    fruitRate: baseRate * arcMultiplier(arc, u),
    speed,
    bombShare: breathing ? 0 : lerp(stage.bombShare[0], stage.bombShare[1], u),
    doubleWaveChance: breathing ? 0 : lerp(stage.doubleWaveChance[0], stage.doubleWaveChance[1], u),
    waveSize: breathing ? [stage.waveSize[0], stage.waveSize[0]] : [stage.waveSize[0], stage.waveSize[1]],
  };
}
