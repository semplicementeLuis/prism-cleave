import { gemsToEject } from './gemFlight.js';

/** The slice of the HUD snapshot the floating fragments react to. */
export interface HudFrame { phase: string; mode: string; lives: number; score: number }

export interface HudActions {
  /** A new run started: phase entered `playing` from a non-play phase, or the score was reset mid-play. */
  newGame: boolean;
  /** Drop undelivered light: ledger.flush()/reset() together with motes.clear(). */
  flushLight: boolean;
  /** Gems to eject now, right → left (game over in Classic with gems still set, e.g. a bomb). */
  eject: number[];
  /** Socket indices that must hold a gem for the new Classic run (the rock rises the non-set ones). */
  rise: number[];
}

const inPlay = (phase: string): boolean => phase === 'playing' || phase === 'paused';

/** Pure decision: previous frame + this frame → what the HUD fragments must do. `prev` null = first frame. */
export function hudActions(prev: HudFrame | null, next: HudFrame): HudActions {
  const prevPhase = prev?.phase ?? '';
  const enteredPlay = next.phase === 'playing' && !inPlay(prevPhase);
  const scoreReset = prev !== null && inPlay(prevPhase) && inPlay(next.phase) && next.score < prev.score;
  const newGame = enteredPlay || scoreReset;
  const left = inPlay(prevPhase) && !inPlay(next.phase);
  const gameOver = prevPhase !== 'gameover' && next.phase === 'gameover';
  const classic = next.mode === 'classic';
  return {
    newGame,
    flushLight: newGame || left,
    eject: gameOver && classic ? gemsToEject(Math.max(0, next.lives), 0) : [],
    rise: newGame && classic ? Array.from({ length: Math.max(0, next.lives) }, (_, i) => i) : [],
  };
}
