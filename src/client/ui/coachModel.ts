/*
 * The recenter coach: an animated how-to shown on the PC the moment a phone links up, closed by the
 * player's first real Recenter. Pure state transitions; HostPage owns the clock and the timers.
 */
import type { GamePhaseMsg } from '../../shared/protocol.js';

/**
 * The phone recenters on its own when it starts streaming; recenters this soon after the link are
 * that automatic one, not the player answering the coach.
 */
export const COACH_GRACE_MS = 1500;
/** How long the "locked on" confirmation stays before the coach fades away. */
export const COACH_DONE_MS = 1500;
/** One loop of the animation (the SVG and the captions share it). */
export const COACH_LOOP_S = 6;

export type CoachState =
  | { kind: 'hidden' }
  | { kind: 'teaching'; sinceMs: number }
  | { kind: 'done'; atMs: number };

export const COACH_HIDDEN: CoachState = { kind: 'hidden' };

/** A phone just linked (a false → true edge). Not mid-run, and never for the mouse. */
export function coachOnLink(
  state: CoachState,
  nowMs: number,
  phase: GamePhaseMsg,
  mouseMode: boolean,
): CoachState {
  if (mouseMode || phase === 'playing') return state;
  return { kind: 'teaching', sinceMs: nowMs };
}

/** A recenter happened (phone button, keyboard C, or the settings button). */
export function coachOnRecenter(state: CoachState, nowMs: number): CoachState {
  if (state.kind !== 'teaching') return state;
  if (nowMs - state.sinceMs < COACH_GRACE_MS) return state;
  return { kind: 'done', atMs: nowMs };
}

export function coachSkip(): CoachState {
  return COACH_HIDDEN;
}

/** Once the confirmation has been shown long enough, the coach goes away. */
export function coachAfterDone(state: CoachState, nowMs: number): CoachState {
  if (state.kind === 'done' && nowMs - state.atMs >= COACH_DONE_MS) return COACH_HIDDEN;
  return state;
}

export function coachVisible(state: CoachState): boolean {
  return state.kind !== 'hidden';
}
