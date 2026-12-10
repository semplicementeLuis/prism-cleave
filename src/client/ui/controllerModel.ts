/*
 * The phone controller's pure logic: the slice chain it shows (the host only sends slice/combo/bomb
 * pulses, so the phone counts its own streak), the crystal colour of each chain tier, and what the
 * contextual pause button does in each game phase. No DOM or timers here.
 */
import type { GameCommandAction, GamePhaseMsg } from '../../shared/protocol.js';
import { GEM_COLORS } from './crystal.js';

/** Two slices closer than this keep the chain alive (looser than the engine's 170 ms combo window). */
export const CHAIN_WINDOW_MS = 900;

export interface ChainState {
  count: number;
  lastAtMs: number;
  /** Best chain since the game started. */
  peak: number;
}

export const EMPTY_CHAIN: ChainState = { count: 0, lastAtMs: -Infinity, peak: 0 };

/** A slice landed at `nowMs`. */
export function chainAfterSlice(state: ChainState, nowMs: number): ChainState {
  const alive = nowMs - state.lastAtMs <= CHAIN_WINDOW_MS;
  const count = alive ? state.count + 1 : 1;
  return { count, lastAtMs: nowMs, peak: Math.max(state.peak, count) };
}

/** A bomb or a dropped fruit breaks the chain (the peak is kept). */
export function chainBroken(state: ChainState): ChainState {
  return { ...state, count: 0, lastAtMs: -Infinity };
}

/** The chain as it reads at `nowMs`: 0 once the window has run out. */
export function liveChain(state: ChainState, nowMs: number): number {
  return nowMs - state.lastAtMs <= CHAIN_WINDOW_MS ? state.count : 0;
}

/** Chain tiers: 0 idle/single, then 3+, 5+, 8+, 12+ slices. */
export const CHAIN_TIER_MIN = [0, 3, 5, 8, 12] as const;
export type ChainTier = 0 | 1 | 2 | 3 | 4;

export function chainTier(count: number): ChainTier {
  let tier = 0;
  for (let i = 1; i < CHAIN_TIER_MIN.length; i++) {
    if (count >= CHAIN_TIER_MIN[i]) tier = i;
  }
  return tier as ChainTier;
}

/** The crystal heats up as the chain grows: ice → sapphire → amethyst → ruby → topaz. */
export const TIER_COLORS: readonly string[] = [
  GEM_COLORS.ice,
  GEM_COLORS.sapphire,
  GEM_COLORS.amethyst,
  GEM_COLORS.ruby,
  GEM_COLORS.topaz,
];

export function chainColor(count: number): string {
  return TIER_COLORS[chainTier(count)];
}

export interface PhaseButton {
  action: GameCommandAction | null;
  label: string;
  icon: 'pause' | 'play' | 'refresh';
}

/** The contextual button next to Recenter: pause while playing, resume when paused, retry at game over. */
export function phaseButton(phase: GamePhaseMsg): PhaseButton {
  switch (phase) {
    case 'playing':
      return { action: 'toggle_pause', label: 'Pause', icon: 'pause' };
    case 'paused':
      return { action: 'toggle_pause', label: 'Resume', icon: 'play' };
    case 'gameover':
      return { action: 'retry', label: 'Retry', icon: 'refresh' };
    default:
      return { action: null, label: 'Pause', icon: 'pause' };
  }
}

/** One line under the score, telling the player what the phone is doing right now. */
export function phaseHint(phase: GamePhaseMsg, holdMode: boolean, armed: boolean): string {
  switch (phase) {
    case 'playing':
      if (!holdMode) return 'Move your wrist to slice';
      return armed ? 'Blade live — swing!' : 'Hold the crystal and swing';
    case 'paused':
      return 'Paused — tap Resume';
    case 'gameover':
      return 'Tap Retry, or slice a crystal on screen';
    default:
      return 'Aim at the screen and slice a crystal';
  }
}
