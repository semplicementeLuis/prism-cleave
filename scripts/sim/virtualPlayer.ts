/**
 * Profiles are calibrated against the pre-ladder curve (git 8499f43): there the beginner lasts ~1:10
 * and the skilled player ~8:00 ("five minutes of easy waves"). Replace with real phone data from
 * localStorage 'prism_cleave_classic_run_log' when available.
 *
 * Headless Classic-mode simulator: plays runs with the real WaveDirector and the engine's flight physics,
 * driven by a virtual player. Used to tune the stage ladder (docs/superpowers/specs/2026-12-09-classic-difficulty-ladder-design.md).
 * Geodes: the real GeodeDirector decides when and which; a hit relic with reset_lives refills the lives,
 * a hit frenzy/swarm geode clears the screen (Focus Mode dissolves the other fruit). Other powers, the
 * Focus pause and bonus fruit are not simulated, so medians stay slightly pessimistic.
 */
import { STAGES, stageAt } from '../../src/client/games/fruitNinja/difficultyLadder.js';
import { GeodeDirector } from '../../src/client/games/fruitNinja/geodeDirector.js';
import type { FruitKind } from '../../src/client/games/fruitNinja/types.js';
import { WaveDirector, type LaunchPlanItem } from '../../src/client/games/fruitNinja/waveDirector.js';

export interface PlayerProfile {
  name: string;
  /** Seconds between a fruit entering the screen and the player reacting to it */
  reactionSec: number;
  /** Fixed cost of one cutting gesture */
  baseCostSec: number;
  /** Blade travel speed, in screen widths per second */
  bladeWidthsPerSec: number;
  /** Chance a gesture whiffs, scaled by speed² of the target */
  missChance: number;
  /** 0..1: how badly the player handles a bomb near the blade path (1 = no avoidance) */
  bombCareless: number;
  /** Chance the player cuts a geode thrown at them */
  geodeHitChance: number;
}

/** What the player can see: the fruit centre is inside the screen (a real blade cannot leave it). */
export function isVisible(e: { x: number; y: number; radius: number }, W: number, H: number): boolean {
  return e.x > e.radius * 0.2 && e.x < W - e.radius * 0.2 && e.y > 0 && e.y < H - e.radius * 0.4;
}

export const BEGINNER: PlayerProfile = {
  name: 'principiante',
  reactionSec: 0.35,
  baseCostSec: 0.28,
  bladeWidthsPerSec: 1.5,
  missChance: 0.03,
  bombCareless: 0.06,
  geodeHitChance: 0.6,
};

export const SKILLED: PlayerProfile = {
  name: 'bravo',
  reactionSec: 0.22,
  baseCostSec: 0.18,
  bladeWidthsPerSec: 2.4,
  missChance: 0.01,
  bombCareless: 0.01,
  geodeHitChance: 0.9,
};

export interface RunResult {
  durationSec: number;
  stageReached: number;
  cause: 'bomb' | 'misses';
  missesByStage: number[];
  fruitsPerSecByStage: number[];
  /** Times a relic refilled the lives */
  livesRestored: number;
}

interface SimEntity {
  id: number;
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  gravityScale: number;
  enteredScreen: boolean;
  seenAt: number;
}

function createRng(seed: number): () => number {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const DT = 1 / 60;
const LIVES = 3;

export function simulateRun(
  profile: PlayerProfile,
  seed: number,
  opts: {
    width?: number;
    height?: number;
    maxSec?: number;
    /** Alternative wave planner, e.g. a previous version for comparison */
    director?: Pick<WaveDirector, 'planNextWave'>;
    /** Simulate geodes (default true) */
    geodes?: boolean;
  } = {},
): RunResult {
  const W = opts.width ?? 1280;
  const H = opts.height ?? 720;
  const maxSec = opts.maxSec ?? 900;
  const minDim = Math.min(W, H);
  const gravity = H * 1.12;
  const cutRadius = 0.12 * minDim;
  const bombRadius = 0.12 * minDim;
  /** Distance from point P to segment AB */
  const segDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    return Math.hypot(px - (ax + u * dx), py - (ay + u * dy));
  };
  const sliceLine = 0.85 * H;

  const rng = createRng(seed);
  const director = opts.director ?? new WaveDirector();
  const geodeDirector = opts.geodes === false ? null : new GeodeDirector();
  let geodeLandsAt = -Infinity;
  let livesRestored = 0;
  const pending: Array<{ at: number; item: LaunchPlanItem }> = [];
  let entities: SimEntity[] = [];
  let nextId = 1;
  let t = 0;
  let waveTimer = 2.0;
  let softCap = 5;
  let lives = LIVES;
  let cause: 'bomb' | 'misses' | null = null;
  const missesByStage = new Array(STAGES.length).fill(0);
  const launchedByStage = new Array(STAGES.length).fill(0);

  let bladeX = W * 0.5;
  let bladeY = H * 0.5;
  let busyUntil = 0;
  let plannedCut: { id: number; at: number } | null = null;

  const posAt = (e: SimEntity, dt: number) => ({
    x: e.x + e.vx * dt,
    y: e.y + e.vy * dt + 0.5 * gravity * e.gravityScale * dt * dt,
  });
  /** Seconds until the entity falls below the slice line (0 if already there and falling). */
  const deadline = (e: SimEntity) => {
    const g = gravity * e.gravityScale;
    const d = sliceLine - e.y;
    if (d <= 0) return e.vy < 0 ? (-e.vy * 2) / g : 0;
    return (-e.vy + Math.sqrt(e.vy * e.vy + 2 * g * d)) / g;
  };

  while (t < maxSec && cause === null) {
    t += DT;

    // Launches
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].at <= t) {
        const it = pending[i].item;
        entities.push({
          id: nextId++,
          kind: it.kind,
          x: it.x,
          y: it.y,
          vx: it.vx,
          vy: it.vy,
          radius: it.radius,
          gravityScale: it.gravityScale ?? 1,
          enteredScreen: false,
          seenAt: Infinity,
        });
        if (it.kind !== 'bomb') launchedByStage[stageAt(t).stage.index - 1]++;
        pending.splice(i, 1);
      }
    }

    // Wave scheduling (mirrors FruitNinjaEngine.scheduleNextWave)
    waveTimer -= DT;
    if (waveTimer <= 0 && pending.length === 0) {
      if (entities.length >= softCap) {
        waveTimer = 0.18;
      } else {
        const plan = director.planNextWave({ width: W, height: H, elapsedSec: t, mode: 'classic', rng });
        softCap = plan.maxOnScreen ?? 11;
        if (plan.pacingPhase === 'breather' && entities.some((e) => e.vy < 0)) {
          waveTimer = 0.22;
        } else {
          for (const item of plan.items) pending.push({ at: t + item.delaySec, item });
          waveTimer = plan.nextWaveDelaySec;
        }
      }
    }

    // Geodes (engine: classic geode director block)
    if (geodeDirector && t >= geodeLandsAt) {
      const ctx = {
        elapsedSec: t,
        sample: stageAt(t),
        lives,
        maxLives: LIVES,
        powerActive: false,
        geodeInFlight: false,
        bombInFlight: entities.some((e) => e.kind === 'bomb'),
        peakClearedClean: false,
        recentCombo4: false,
      };
      if (geodeDirector.shouldSpawn(ctx)) {
        const kind = geodeDirector.pickKind(ctx, rng);
        const power = kind === 'geode_relic' ? geodeDirector.pickPower(ctx, rng) : null;
        geodeLandsAt = t + 3;
        if (rng() < profile.geodeHitChance) {
          if (power === 'reset_lives' && lives < LIVES) {
            lives = LIVES;
            livesRestored++;
          } else if (kind !== 'geode_relic') {
            // Focus Mode dissolves every other fruit and pending launch without penalty
            entities = [];
            pending.length = 0;
          }
        }
      }
    }

    // Physics + drops
    const survivors: SimEntity[] = [];
    for (const e of entities) {
      e.x += e.vx * DT;
      e.y += e.vy * DT;
      e.vy += gravity * e.gravityScale * DT;
      // enteredScreen mirrors the engine (it decides whether a drop costs a life);
      // seenAt is when the player can actually see the fruit.
      if (!e.enteredScreen && e.x > e.radius * 0.2 && e.x < W - e.radius * 0.2 && e.y < H - e.radius * 0.4) {
        e.enteredScreen = true;
      }
      if (e.seenAt === Infinity && isVisible(e, W, H)) e.seenAt = t;
      if (e.y > H + e.radius * 2.2 && e.vy > 0) {
        if (e.kind !== 'bomb' && e.enteredScreen) {
          lives--;
          missesByStage[stageAt(t).stage.index - 1]++;
          if (lives <= 0) cause = 'misses';
        }
        continue;
      }
      survivors.push(e);
    }
    entities = survivors;
    if (cause) break;

    // Player: execute the planned cut
    if (plannedCut && t >= plannedCut.at) {
      const target = entities.find((e) => e.id === plannedCut!.id);
      plannedCut = null;
      if (target) {
        const px = target.x;
        const py = target.y;
        const whiff = rng() < profile.missChance * target.gravityScale;
        if (!whiff) {
          // The swipe runs from the previous blade position through the target (overshooting a bit):
          // every fruit close to that path is cut.
          const len = Math.hypot(px - bladeX, py - bladeY) || 1;
          const ex = px + ((px - bladeX) / len) * cutRadius;
          const ey = py + ((py - bladeY) / len) * cutRadius;
          entities = entities.filter(
            (e) =>
              e.kind === 'bomb' ||
              (e.id !== target.id && segDist(e.x, e.y, bladeX, bladeY, ex, ey) > cutRadius * 0.6 + e.radius * 0.5),
          );
          for (const b of entities) {
            if (b.kind !== 'bomb') continue;
            const d = segDist(b.x, b.y, bladeX, bladeY, ex, ey);
            if (d < bombRadius && rng() < profile.bombCareless * (1 - d / bombRadius)) {
              cause = 'bomb';
              break;
            }
          }
        }
        bladeX = px;
        bladeY = py;
      }
      if (cause) break;
    }

    // Player: choose the next target (earliest deadline it can still reach)
    if (!plannedCut && t >= busyUntil) {
      const candidates = entities
        .filter((e) => e.kind !== 'bomb' && e.y < sliceLine && t - e.seenAt >= profile.reactionSec)
        .map((e) => ({ e, dl: deadline(e) }))
        .sort((a, b) => a.dl - b.dl);
      for (const { e, dl } of candidates) {
        const p0 = posAt(e, profile.baseCostSec);
        let cost = profile.baseCostSec + Math.hypot(p0.x - bladeX, p0.y - bladeY) / (profile.bladeWidthsPerSec * W);
        const p1 = posAt(e, cost);
        cost = profile.baseCostSec + Math.hypot(p1.x - bladeX, p1.y - bladeY) / (profile.bladeWidthsPerSec * W);
        if (cost <= dl) {
          plannedCut = { id: e.id, at: t + cost };
          busyUntil = t + cost;
          break;
        }
      }
    }
  }

  const reached = stageAt(t).stage.index;
  const fruitsPerSecByStage = STAGES.slice(0, reached).map((s, i) => {
    const end = i + 1 < STAGES.length ? Math.min(t, STAGES[i + 1].startSec) : t;
    const dur = Math.max(1e-6, end - s.startSec);
    return launchedByStage[i] / dur;
  });
  return {
    durationSec: Math.round(t * 100) / 100,
    stageReached: reached,
    cause: cause ?? 'misses',
    missesByStage: missesByStage.slice(0, reached),
    fruitsPerSecByStage,
    livesRestored,
  };
}
