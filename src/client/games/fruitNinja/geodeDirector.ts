/**
 * Classic mode: decides when a closed geode is thrown and which one, from the state of the run.
 * The only adaptive piece of the difficulty design: it helps or rewards, it never changes the waves.
 */
import type { StageSample } from './difficultyLadder.js';
import type { GeodeKind, RelicPowerKind } from './types.js';
import { pickRelicPower } from './waveDirector.js';

export interface GeodeDirectorContext {
  elapsedSec: number;
  sample: StageSample;
  lives: number;
  maxLives: number;
  powerActive: boolean;
  geodeInFlight: boolean;
  bombInFlight: boolean;
  /** Set by the engine when a peak turns into a breather with no life lost */
  peakClearedClean: boolean;
  /** Combo >= 4 in the last 10 s */
  recentCombo4: boolean;
}

const FIRST_GEODE_SEC = 30;
const MIN_GAP_SEC = 20;
const BUILD_GRACE_SEC = 3;

export class GeodeDirector {
  private lastSpawnSec = -Infinity;
  private lastKind: GeodeKind | null = null;
  private lastStageKey: string | null = null;
  private spawned = 0;
  private resetLivesUsed = false;

  reset(): void {
    this.lastSpawnSec = -Infinity;
    this.lastKind = null;
    this.lastStageKey = null;
    this.spawned = 0;
    this.resetLivesUsed = false;
  }

  shouldSpawn(ctx: GeodeDirectorContext): boolean {
    if (ctx.elapsedSec < FIRST_GEODE_SEC) return false;
    if (ctx.elapsedSec - this.lastSpawnSec < MIN_GAP_SEC) return false;
    if (ctx.powerActive || ctx.geodeInFlight || ctx.bombInFlight) return false;
    const { sample } = ctx;
    const inWindow = sample.arc === 'breather' || (sample.arc === 'build' && sample.secIntoStage <= BUILD_GRACE_SEC);
    if (!inWindow) return false;
    return stageKey(sample) !== this.lastStageKey;
  }

  pickKind(ctx: GeodeDirectorContext, rng: () => number = Math.random): GeodeKind {
    let kind: GeodeKind;
    if (this.spawned === 0) {
      kind = 'geode_swarm';
    } else {
      const weights: Record<GeodeKind, number> = { geode_frenzy: 1, geode_swarm: 1, geode_relic: 1 };
      if (ctx.lives <= 1) weights.geode_relic *= 2.5;
      if (ctx.peakClearedClean) weights.geode_frenzy *= 2;
      if (ctx.recentCombo4) weights.geode_swarm *= 1.5;
      const pool = (Object.keys(weights) as GeodeKind[]).filter((k) => k !== this.lastKind);
      const total = pool.reduce((s, k) => s + weights[k], 0);
      let r = rng() * total;
      kind = pool[pool.length - 1];
      for (const k of pool) {
        r -= weights[k];
        if (r <= 0) {
          kind = k;
          break;
        }
      }
    }
    this.lastKind = kind;
    this.lastSpawnSec = ctx.elapsedSec;
    this.lastStageKey = stageKey(ctx.sample);
    this.spawned++;
    return kind;
  }

  pickPower(ctx: GeodeDirectorContext, rng: () => number = Math.random): RelicPowerKind {
    const power = pickRelicPower('classic', ctx.lives, ctx.maxLives, rng, {
      stageIndex: ctx.sample.stage.index,
      resetLivesUsed: this.resetLivesUsed,
    });
    if (power === 'reset_lives') this.resetLivesUsed = true;
    return power;
  }
}

function stageKey(sample: StageSample): string {
  return `${sample.stage.index}:${sample.block}`;
}
