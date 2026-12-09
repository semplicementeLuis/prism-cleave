import { clamp } from '../../../shared/math.js';
import {
  FRUIT_SPECS,
  PLAYABLE_FRUITS,
  RELIC_POWER_SPECS,
  type FruitKind,
  type GameMode,
  type GeodeKind,
  type PacingPhase,
  type RelicPowerKind,
} from './types.js';

export const GEODE_GRAVITY_FACTOR = 0.78;

export type FormationKind =
  | 'fan_arc'
  | 'cascade_stream'
  | 'cross_scissor'
  | 'side_volley'
  | 'twin_pillars'
  | 'apex_cluster'
  | 'bomb_split'
  | 'frenzy_barrage';

export interface RollercoasterSample {
  pacingPhase: PacingPhase;
  intensity: number;
  baseline: number;
  shapedWave: number;
}

export interface LaunchPlanItem {
  delaySec: number;
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  vrX: number;
  vrY: number;
  vrZ: number;
  formation: FormationKind;
  apexX: number;
  apexY: number;
  tApex: number;
  launchAngleDeg: number;
  isBonusFruit?: boolean;
}

export interface WavePlan {
  pacingPhase: PacingPhase;
  intensity: number;
  baseline: number;
  formation: FormationKind;
  nextWaveDelaySec: number;
  items: LaunchPlanItem[];
}

export interface WaveDirectorContext {
  width: number;
  height: number;
  elapsedSec: number;
  mode: GameMode;
  frenzyActive?: boolean;
  rng?: () => number;
}

export function pickRelicPower(
  mode: GameMode,
  lives: number,
  maxLives: number,
  rng: () => number = Math.random,
): RelicPowerKind {
  const candidates = (Object.keys(RELIC_POWER_SPECS) as RelicPowerKind[]).filter((k) => {
    const spec = RELIC_POWER_SPECS[k];
    if (!spec.modes.includes(mode)) return false;
    if (k === 'reset_lives' && lives >= maxLives) return false;
    return true;
  });
  const weighted = candidates.map((k) => {
    let w = 1.0;
    if (k === 'reset_lives') w = lives <= 1 ? 3.2 : 1.6;
    else if (mode === 'zen') {
      if (k === 'time_bonus' || k === 'wide_blade' || k === 'combo_extend') w = 1.15;
      else if (k === 'slow_mo') w = 0.95;
    }
    return { k, w };
  });
  const total = weighted.reduce((s, it) => s + it.w, 0);
  let r = rng() * total;
  for (const it of weighted) {
    r -= it.w;
    if (r <= 0) return it.k;
  }
  return weighted[0]?.k ?? 'double_points';
}

export function createGeodeSpawnParams(
  kind: GeodeKind,
  width: number,
  height: number,
  rng: () => number = Math.random,
): {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  vrX: number;
  vrY: number;
  vrZ: number;
} {
  const w = Math.max(320, width);
  const h = Math.max(240, height);
  const minDim = Math.min(w, h);
  const baseFrac = kind === 'geode_swarm' ? 0.086 : kind === 'geode_frenzy' ? 0.084 : 0.08;
  const radius = minDim * baseFrac;
  const x0 = w * (0.28 + rng() * 0.44);
  const y0 = h + radius + 24;
  const apexX = w * (0.3 + rng() * 0.4);
  const apexY = h * (0.22 + rng() * 0.12);
  const gravity = h * 1.12 * GEODE_GRAVITY_FACTOR;
  const climbDist = Math.max(h * 0.38, y0 - apexY);
  const vy = -Math.sqrt(2 * gravity * climbDist);
  const tApex = Math.abs(vy) / gravity;
  const vx = clamp((apexX - x0) / Math.max(0.35, tApex), -w * 0.42, w * 0.42);
  return {
    x: x0,
    y: y0,
    vx,
    vy,
    radius,
    vrX: (rng() - 0.5) * 2.4,
    vrY: (rng() - 0.5) * 2.8,
    vrZ: (rng() - 0.5) * 2.0,
  };
}

export function evaluateRollercoaster(elapsedSec: number, mode: GameMode): RollercoasterSample {
  const t = Math.max(0, elapsedSec);

  if (mode === 'zen') {
    const baseline = clamp(0.2 + 0.48 * clamp(t / 60, 0, 1), 0.2, 0.68);
    if (t >= 50) {
      const climaxT = clamp((t - 50) / 10, 0, 1);
      return {
        pacingPhase: 'climax',
        intensity: clamp(0.85 + 0.15 * climaxT, 0.85, 1.0),
        baseline,
        shapedWave: 1,
      };
    }

    const f0 = 1 / 17;
    const f1 = 1 / 11;
    const phi = 2 * Math.PI * (f0 * t + (0.5 * (f1 - f0) * t * t) / 50);
    const rawOsc = 0.5 - 0.5 * Math.cos(phi);
    const shapedWave = Math.pow(rawOsc, 1.35);
    const peakAmp = 0.28 + 0.1 * clamp(t / 50, 0, 1);
    const intensity = clamp(baseline + peakAmp * shapedWave, 0.18, 0.94);
    const pacingPhase: PacingPhase = shapedWave < 0.25 ? 'breather' : shapedWave < 0.7 ? 'build' : 'peak';
    return { pacingPhase, intensity, baseline, shapedWave };
  }

  // Classic mode: rising baseline + continuous accelerating peak frequency
  const baseline = clamp(0.14 + 0.56 * (1 - Math.exp(-t / 135)), 0.14, 0.7);
  const f0 = 1 / 24;
  const fMax = 1 / 11;
  const tau = 110;
  const phi = 2 * Math.PI * (fMax * t - (fMax - f0) * tau * (1 - Math.exp(-t / tau)));
  const rawOsc = 0.5 - 0.5 * Math.cos(phi);
  const shapedWave = Math.pow(rawOsc, 1.35);
  const peakAmp = 0.28 + 0.12 * clamp(t / 140, 0, 1);
  const intensity = clamp(baseline + peakAmp * shapedWave, 0.12, 1.0);
  const pacingPhase: PacingPhase = shapedWave < 0.25 ? 'breather' : shapedWave < 0.7 ? 'build' : 'peak';

  return { pacingPhase, intensity, baseline, shapedWave };
}

interface BallisticSolution {
  vx: number;
  vy: number;
  apexX: number;
  apexY: number;
  tApex: number;
  launchAngleDeg: number;
  isBonusFruit?: boolean;
}

export function solveBallisticLaunch(
  width: number,
  height: number,
  x0: number,
  y0: number,
  targetApexX: number,
  targetApexY: number,
): BallisticSolution {
  const gravity = height * 1.12;
  const apexY = clamp(targetApexY, height * 0.16, height * 0.42);
  const apexX = clamp(targetApexX, width * 0.14, width * 0.86);

  const climbDist = Math.max(height * 0.35, y0 - apexY);
  const vy = -Math.sqrt(2 * gravity * climbDist);
  const tApex = Math.abs(vy) / gravity;

  let vx = (apexX - x0) / Math.max(0.28, tApex);

  // Keep trajectory inside [0.06 * W, 0.94 * W] across the upper sliceable zone (y <= 0.75 * H)
  const tDown75 = Math.sqrt(Math.max(0.02, (2 * Math.max(0.04 * height, height * 0.75 - apexY)) / gravity));
  const minSafeX = width * 0.06;
  const maxSafeX = width * 0.94;
  if (apexX + vx * tDown75 > maxSafeX) {
    vx = Math.min(vx, (maxSafeX - apexX) / tDown75);
  }
  if (apexX + vx * tDown75 < minSafeX) {
    vx = Math.max(vx, (minSafeX - apexX) / tDown75);
  }
  vx = clamp(vx, -width * 0.62, width * 0.62);

  const actualApexX = clamp(x0 + vx * tApex, width * 0.08, width * 0.92);
  const launchAngleDeg = (Math.atan2(-vy, vx) * 180) / Math.PI;

  return { vx, vy, apexX: actualApexX, apexY, tApex, launchAngleDeg };
}

export class WaveDirector {
  private lastFormation: FormationKind | null = null;
  private lastWaveHadBombs = false;

  reset(): void {
    this.lastFormation = null;
    this.lastWaveHadBombs = false;
  }

  planNextWave(ctx: WaveDirectorContext): WavePlan {
    const rng = ctx.rng ?? Math.random;
    const width = Math.max(320, ctx.width);
    const height = Math.max(240, ctx.height);
    const minDim = Math.min(width, height);
    const { pacingPhase, intensity, baseline } = evaluateRollercoaster(ctx.elapsedSec, ctx.mode);
    const frenzy = Boolean(ctx.frenzyActive);

    const baseCount = this.pickFruitCount(pacingPhase, intensity, ctx.mode, rng);
    const fruitCount = frenzy ? clamp(baseCount * 2, 6, 10) : baseCount;
    const formation = frenzy
      ? this.pickFrenzyFormation(rng)
      : this.pickFormation(pacingPhase, ctx.mode, fruitCount, ctx.elapsedSec, rng);
    this.lastFormation = formation;

    const fruitBag = this.buildFruitBag(fruitCount, rng);
    const items = this.buildFormationItems(formation, fruitBag, width, height, minDim, intensity, rng);

    const bombCount = frenzy
      ? 0
      : this.pickBombCount(pacingPhase, intensity, ctx.mode, ctx.elapsedSec, fruitCount, formation, rng);
    if (bombCount > 0) {
      this.injectSafeBombs(items, bombCount, formation, width, height, minDim, rng);
      this.lastWaveHadBombs = true;
    } else {
      this.lastWaveHadBombs = false;
    }

    const rawDelay = this.computeNextDelay(pacingPhase, baseline, items, rng);
    const nextWaveDelaySec = frenzy ? Math.max(0.55, rawDelay * 0.62) : rawDelay;

    return {
      pacingPhase,
      intensity,
      baseline,
      formation,
      nextWaveDelaySec,
      items,
    };
  }

  private pickFrenzyFormation(rng: () => number): FormationKind {
    const pool: Array<{ kind: FormationKind; weight: number }> = [
      { kind: 'frenzy_barrage', weight: 3.5 },
      { kind: 'side_volley', weight: 2.5 },
      { kind: 'fan_arc', weight: 2.0 },
      { kind: 'cross_scissor', weight: 2.0 },
    ];
    const filtered = pool.filter((w) => w.kind !== this.lastFormation);
    const list = filtered.length > 0 ? filtered : pool;
    const totalW = list.reduce((s, it) => s + it.weight, 0);
    let r = rng() * totalW;
    for (const it of list) {
      r -= it.weight;
      if (r <= 0) return it.kind;
    }
    return list[0].kind;
  }

  private pickFruitCount(
    phase: PacingPhase,
    intensity: number,
    mode: GameMode,
    rng: () => number,
  ): number {
    if (phase === 'breather') {
      const base = intensity < 0.25 ? 2 : 3;
      return rng() < 0.35 && intensity > 0.3 ? base + 1 : base;
    }
    if (phase === 'build') {
      const min = 3;
      const max = Math.round(3.5 + intensity * 2.0);
      return min + Math.floor(rng() * (max - min + 1));
    }
    if (phase === 'peak') {
      const min = mode === 'zen' ? 5 : 4;
      const max = Math.round(5 + intensity * (mode === 'zen' ? 3 : 2.5));
      return min + Math.floor(rng() * (max - min + 1));
    }
    // climax
    return 6 + Math.floor(rng() * 3); // 6..8
  }

  private pickFormation(
    phase: PacingPhase,
    mode: GameMode,
    fruitCount: number,
    elapsedSec: number,
    rng: () => number,
  ): FormationKind {
    let weighted: Array<{ kind: FormationKind; weight: number }>;

    if (phase === 'breather') {
      weighted = [
        { kind: 'fan_arc', weight: 4 },
        { kind: 'cascade_stream', weight: 3.5 },
        { kind: 'apex_cluster', weight: 2.5 },
        { kind: 'twin_pillars', weight: 1.5 },
      ];
    } else if (phase === 'build') {
      weighted = [
        { kind: 'cascade_stream', weight: 3 },
        { kind: 'cross_scissor', weight: 3 },
        { kind: 'twin_pillars', weight: 2.5 },
        { kind: 'fan_arc', weight: 2 },
        { kind: 'side_volley', weight: 2 },
        { kind: 'apex_cluster', weight: 2 },
      ];
      if (mode === 'classic' && elapsedSec >= 10 && fruitCount >= 3) {
        weighted.push({ kind: 'bomb_split', weight: 2 });
      }
    } else if (phase === 'peak') {
      weighted = [
        { kind: 'cross_scissor', weight: 3 },
        { kind: 'side_volley', weight: 3 },
        { kind: 'frenzy_barrage', weight: 3 },
        { kind: 'twin_pillars', weight: 2.5 },
        { kind: 'cascade_stream', weight: 2 },
        { kind: 'apex_cluster', weight: 2 },
      ];
      if (mode === 'classic' && elapsedSec >= 12) {
        weighted.push({ kind: 'bomb_split', weight: 2.5 });
      }
    } else {
      // climax
      weighted = [
        { kind: 'frenzy_barrage', weight: 4.5 },
        { kind: 'side_volley', weight: 2.5 },
        { kind: 'cross_scissor', weight: 2.5 },
        { kind: 'apex_cluster', weight: 2 },
      ];
    }

    const filtered = weighted.filter((w) => w.kind !== this.lastFormation);
    const pool = filtered.length > 0 ? filtered : weighted;
    const totalW = pool.reduce((sum, item) => sum + item.weight, 0);
    let r = rng() * totalW;
    for (const item of pool) {
      r -= item.weight;
      if (r <= 0) return item.kind;
    }
    return pool[0].kind;
  }

  private buildFruitBag(count: number, rng: () => number): FruitKind[] {
    const bag: FruitKind[] = [];
    const pickWeightedCycle = (): FruitKind[] => {
      const pool = PLAYABLE_FRUITS.map((kind) => ({
        kind,
        // Efraimidis-Spirakis weighted shuffle: higher spawnWeight trends earlier in the cycle
        key: Math.pow(Math.max(1e-6, rng()), 1 / Math.max(0.05, FRUIT_SPECS[kind].spawnWeight)),
      }));
      pool.sort((a, b) => b.key - a.key);
      return pool.map((p) => p.kind);
    };
    while (bag.length < count) {
      const cycle = pickWeightedCycle();
      for (const k of cycle) {
        if (bag.length < count) bag.push(k);
      }
    }
    return bag;
  }

  private makeItem(
    kind: FruitKind,
    delaySec: number,
    x0: number,
    y0: number,
    apexX: number,
    apexY: number,
    width: number,
    height: number,
    minDim: number,
    formation: FormationKind,
    rng: () => number,
  ): LaunchPlanItem {
    const radius = minDim * FRUIT_SPECS[kind].baseRadius;
    const sol = solveBallisticLaunch(width, height, x0, y0, apexX, apexY);
    const travelDir = sol.vx >= 0 ? 1 : -1;

    return {
      delaySec,
      kind,
      x: x0,
      y: y0,
      vx: sol.vx,
      vy: sol.vy,
      radius,
      vrX: (rng() - 0.5) * 3.4 + (rng() > 0.5 ? 0.8 : -0.8),
      vrY: (rng() - 0.5) * 4.0 + (rng() > 0.5 ? 1.0 : -1.0),
      vrZ: travelDir * (1.2 + rng() * 1.4),
      formation,
      apexX: sol.apexX,
      apexY: sol.apexY,
      tApex: sol.tApex,
      launchAngleDeg: sol.launchAngleDeg,
    };
  }

  private buildFormationItems(
    formation: FormationKind,
    fruits: FruitKind[],
    width: number,
    height: number,
    minDim: number,
    intensity: number,
    rng: () => number,
  ): LaunchPlanItem[] {
    const n = fruits.length;
    const items: LaunchPlanItem[] = [];

    switch (formation) {
      case 'fan_arc': {
        const originX = width * (0.36 + rng() * 0.28);
        const fanWidth = width * clamp(0.38 + n * 0.06, 0.38, 0.68);
        const startApexX = clamp(originX - fanWidth * 0.5, width * 0.16, width * 0.5);
        for (let i = 0; i < n; i++) {
          const frac = n === 1 ? 0.5 : i / (n - 1);
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const x0 = clamp(originX + (frac - 0.5) * r * 1.8, width * 0.18, width * 0.82);
          const y0 = height + r + 18 + rng() * 24;
          const apexX = clamp(startApexX + frac * fanWidth, width * 0.15, width * 0.85);
          const archLift = Math.sin(frac * Math.PI) * 0.08;
          const apexY = height * (0.27 - archLift + (rng() - 0.5) * 0.04);
          items.push(this.makeItem(kind, i * 0.05, x0, y0, apexX, apexY, width, height, minDim, formation, rng));
        }
        break;
      }

      case 'cascade_stream': {
        const leftToRight = rng() < 0.5;
        const stepDelay = clamp(0.22 - intensity * 0.08, 0.13, 0.22);
        for (let i = 0; i < n; i++) {
          const frac = n === 1 ? 0.5 : i / (n - 1);
          const dirFrac = leftToRight ? frac : 1 - frac;
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const x0 = width * (0.18 + dirFrac * 0.64);
          const y0 = height + r + 20;
          const apexX = clamp(x0 + (leftToRight ? 0.06 : -0.06) * width, width * 0.16, width * 0.84);
          const apexY = height * (0.22 + (i % 2) * 0.06 + rng() * 0.04);
          items.push(
            this.makeItem(kind, i * stepDelay, x0, y0, apexX, apexY, width, height, minDim, formation, rng),
          );
        }
        break;
      }

      case 'cross_scissor': {
        for (let i = 0; i < n; i++) {
          const fromLeft = i % 2 === 0;
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const x0 = width * (fromLeft ? 0.15 + rng() * 0.12 : 0.73 + rng() * 0.12);
          const y0 = height + r + 20 + Math.floor(i / 2) * 18;
          const apexX = width * (fromLeft ? 0.56 + rng() * 0.18 : 0.26 + rng() * 0.18);
          const apexY = height * (0.2 + (i % 3) * 0.055);
          const delay = Math.floor(i / 2) * 0.16 + (fromLeft ? 0 : 0.06);
          items.push(this.makeItem(kind, delay, x0, y0, apexX, apexY, width, height, minDim, formation, rng));
        }
        break;
      }

      case 'side_volley': {
        for (let i = 0; i < n; i++) {
          const fromLeft = i % 2 === 0;
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const x0 = fromLeft ? -r * 0.8 : width + r * 0.8;
          const y0 = height * (0.64 + rng() * 0.15);
          const apexX = width * (fromLeft ? 0.44 + rng() * 0.22 : 0.34 + rng() * 0.22);
          const apexY = height * (0.22 + rng() * 0.13);
          const delay = Math.floor(i / 2) * 0.22 + (i % 2) * 0.08;
          items.push(this.makeItem(kind, delay, x0, y0, apexX, apexY, width, height, minDim, formation, rng));
        }
        break;
      }

      case 'twin_pillars': {
        for (let i = 0; i < n; i++) {
          const isLeft = i % 2 === 0;
          const pairIdx = Math.floor(i / 2);
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const centerFrac = isLeft ? 0.27 : 0.73;
          const x0 = width * (centerFrac + (rng() - 0.5) * 0.08);
          const y0 = height + r + 20;
          const apexX = width * (centerFrac + (rng() - 0.5) * 0.1);
          const apexY = height * (0.2 + pairIdx * 0.055 + rng() * 0.03);
          const delay = (isLeft ? 0 : 0.18) + pairIdx * 0.12;
          items.push(this.makeItem(kind, delay, x0, y0, apexX, apexY, width, height, minDim, formation, rng));
        }
        break;
      }

      case 'apex_cluster': {
        const centerX = width * (0.34 + rng() * 0.32);
        const clusterSpan = Math.min(width * 0.46, Math.max(minDim * 0.34, n * minDim * 0.16));
        const sharedApexY = height * (0.21 + rng() * 0.08);
        const gravity = height * 1.12;

        // Solve base flight time so all fruits reach their horizontal apex line together
        const baseClimb = height + minDim * 0.07 - sharedApexY;
        const baseTApex = Math.sqrt((2 * baseClimb) / gravity);

        for (let i = 0; i < n; i++) {
          const frac = n === 1 ? 0.5 : i / (n - 1);
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const x0 = width * (0.16 + rng() * 0.68);
          const y0 = height + r + 20;
          const apexX = clamp(centerX + (frac - 0.5) * clusterSpan, width * 0.15, width * 0.85);
          const apexY = sharedApexY + (i % 2 === 0 ? -0.02 : 0.025) * height;
          const item = this.makeItem(kind, 0, x0, y0, apexX, apexY, width, height, minDim, formation, rng);
          item.delaySec = Math.max(0, baseTApex - item.tApex + (rng() - 0.5) * 0.04);
          items.push(item);
        }
        break;
      }

      case 'bomb_split':
      case 'frenzy_barrage':
      default: {
        const stepDelay = formation === 'frenzy_barrage' ? 0.11 : 0.13;
        for (let i = 0; i < n; i++) {
          const frac = n === 1 ? 0.5 : i / (n - 1);
          const kind = fruits[i];
          const r = minDim * FRUIT_SPECS[kind].baseRadius;
          const x0 = width * clamp(0.16 + frac * 0.68 + (rng() - 0.5) * 0.1, 0.14, 0.86);
          const y0 = height + r + 18 + (i % 2) * 26;
          const apexX = width * clamp(0.18 + ((i + 0.5) / n) * 0.64 + (rng() - 0.5) * 0.08, 0.15, 0.85);
          const tier = i % 2 === 0 ? 0.18 + rng() * 0.07 : 0.28 + rng() * 0.08;
          const apexY = height * tier;
          items.push(
            this.makeItem(kind, i * stepDelay, x0, y0, apexX, apexY, width, height, minDim, formation, rng),
          );
        }
        break;
      }
    }

    return items;
  }

  private pickBombCount(
    phase: PacingPhase,
    intensity: number,
    mode: GameMode,
    elapsedSec: number,
    fruitCount: number,
    formation: FormationKind,
    rng: () => number,
  ): number {
    if (mode === 'zen' || elapsedSec < 7.5 || fruitCount < 2) return 0;

    // Max 40% bombs of total entities => bombs <= floor(2/3 * fruitCount)
    const ratioCap = Math.floor((fruitCount * 2) / 3);
    if (ratioCap <= 0) return 0;

    if (phase === 'breather') {
      if (elapsedSec < 65) return 0;
      return rng() < 0.2 ? 1 : 0;
    }

    if (phase === 'build') {
      if (intensity < 0.4 && this.lastWaveHadBombs) return 0;
      const prob = formation === 'bomb_split' ? 0.9 : clamp(0.28 + intensity * 0.35, 0.28, 0.65);
      if (rng() >= prob) return 0;
      const want = elapsedSec >= 75 && fruitCount >= 4 && rng() < 0.35 ? 2 : 1;
      return Math.min(want, ratioCap);
    }

    // peak
    const prob = formation === 'bomb_split' ? 0.95 : clamp(0.55 + intensity * 0.3, 0.55, 0.85);
    if (rng() >= prob) return 0;
    let want = 1 + (rng() < 0.62 ? 1 : 0);
    if (elapsedSec >= 110 && fruitCount >= 5 && rng() < 0.32) {
      want = 3;
    }
    return Math.min(want, ratioCap);
  }

  private injectSafeBombs(
    items: LaunchPlanItem[],
    bombCount: number,
    formation: FormationKind,
    width: number,
    height: number,
    minDim: number,
    rng: () => number,
  ): void {
    const fruitItems = items.filter((it) => it.kind !== 'bomb');
    const bombRadius = minDim * FRUIT_SPECS.bomb.baseRadius;
    const minSafeRadius = minDim * FRUIT_SPECS.watermelon.baseRadius * 2.35;
    const minSafeTimeGap = 0.35;
    const candidateFracs = [0.16, 0.28, 0.4, 0.5, 0.6, 0.72, 0.84];
    const candidateYFracs = [0.22, 0.31, 0.39];

    for (let b = 0; b < bombCount; b++) {
      let bestItem: LaunchPlanItem | null = null;
      let bestScore = -1;

      const x0 = width * (0.2 + rng() * 0.6);
      const y0 = height + bombRadius + 24;
      const baseDelay = 0.08 + b * 0.24;
      const candidateDelays = [baseDelay, baseDelay + 0.38, baseDelay + 0.72];

      for (const delay of candidateDelays) {
        for (const frac of candidateFracs) {
          for (const yFrac of candidateYFracs) {
            const apexX = width * clamp(frac + (rng() - 0.5) * 0.04, 0.14, 0.86);
            const apexY = height * yFrac;
            const candidate = this.makeItem('bomb', delay, x0, y0, apexX, apexY, width, height, minDim, formation, rng);
            const candApexT = candidate.delaySec + candidate.tApex;

            let worstClearance = Infinity;
            for (const f of fruitItems) {
              const dist = Math.hypot(candidate.apexX - f.apexX, candidate.apexY - f.apexY);
              const dt = Math.abs(candApexT - (f.delaySec + f.tApex));
              const clearance = Math.max(dist / minSafeRadius, dt / minSafeTimeGap);
              if (clearance < worstClearance) worstClearance = clearance;
            }
            for (const existing of items) {
              if (existing.kind !== 'bomb') continue;
              const dist = Math.hypot(candidate.apexX - existing.apexX, candidate.apexY - existing.apexY);
              const dt = Math.abs(candApexT - (existing.delaySec + existing.tApex));
              const clearance = Math.max(dist / minSafeRadius, dt / 0.26);
              if (clearance < worstClearance) worstClearance = clearance;
            }

            if (worstClearance > bestScore) {
              bestScore = worstClearance;
              bestItem = candidate;
            }
          }
        }
        if (bestScore >= 1.05) break;
      }

      if (bestItem) {
        if (bestScore < 1.0) {
          // Guarantee temporal clearance after all fruits reach apex
          const maxFruitApexT = fruitItems.reduce((m, f) => Math.max(m, f.delaySec + f.tApex), 0);
          bestItem.delaySec = Math.max(bestItem.delaySec, maxFruitApexT - bestItem.tApex + minSafeTimeGap + b * 0.25);
        }
        items.push(bestItem);
      }
    }
  }

  private computeNextDelay(
    phase: PacingPhase,
    baseline: number,
    items: LaunchPlanItem[],
    rng: () => number,
  ): number {
    const maxItemDelay = items.reduce((m, it) => Math.max(m, it.delaySec), 0);
    const baselineShrink = clamp((baseline - 0.14) / 0.56, 0, 1);

    let baseGap: number;
    if (phase === 'breather') {
      baseGap = 1.75 + rng() * 0.55 - baselineShrink * 0.55; // 1.75..2.30 down toward 1.20
      baseGap = clamp(baseGap, 1.2, 2.35);
    } else if (phase === 'build') {
      baseGap = 1.3 + rng() * 0.45 - baselineShrink * 0.25;
      baseGap = clamp(baseGap, 1.05, 1.75);
    } else if (phase === 'peak') {
      baseGap = 0.9 + rng() * 0.4;
    } else {
      baseGap = 0.78 + rng() * 0.27;
    }

    return baseGap + maxItemDelay * 0.55;
  }
}
