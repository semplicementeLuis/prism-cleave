/*
 * Pure model of the settings drawer: slider ranges (unchanged from before the restyle), the
 * human labels shown instead of Hz / raw floats, the connection line and the remembered
 * "Avanzate" disclosure. No React, no DOM: tested in tests/settings.test.ts.
 */

export interface SliderRange {
  min: number;
  max: number;
  step: number;
}

/** The tuning ranges, identical to the pre-restyle drawer: the restyle only relabels them. */
export const CONTROL_SLIDERS = {
  halfFovXDeg: { min: 14, max: 48, step: 1 },
  minCutoff: { min: 0.3, max: 5.0, step: 0.1 },
  slashSpeedThreshold: { min: 0.5, max: 3.2, step: 0.05 },
  beta: { min: 0, max: 24, step: 0.5 },
} as const satisfies Record<string, SliderRange>;

/** "Gesture width" (halfFovXDeg): how wide a wrist sweep crosses the screen, as the whole arc. */
export function gestureWidthLabel(halfFovXDeg: number): string {
  const word = halfFovXDeg <= 22 ? 'Short' : halfFovXDeg <= 34 ? 'Medium' : 'Wide';
  return `${word} · ${Math.round(halfFovXDeg * 2)}°`;
}

/** "Stability" (1€ minCutoff): a low cutoff holds a still cursor steady, a high one follows sooner. */
export function stabilityLabel(minCutoff: number): string {
  if (minCutoff < 0.8) return 'Very steady';
  if (minCutoff < 1.3) return 'Steady';
  if (minCutoff < 2.2) return 'Balanced';
  if (minCutoff < 3.4) return 'Responsive';
  return 'Very responsive';
}

/** "Slash strength" (slashSpeedThreshold): how firm a swing must be to count as a cut. */
export function slashStrengthLabel(threshold: number): string {
  if (threshold < 0.9) return 'Light';
  if (threshold < 1.6) return 'Medium';
  if (threshold < 2.4) return 'Firm';
  return 'Very firm';
}

/** Lit share of a slider groove, 0..100. */
export function rangeFillPct(value: number, r: SliderRange): number {
  const p = ((value - r.min) / (r.max - r.min)) * 100;
  return Math.max(0, Math.min(100, Math.round(p * 100) / 100));
}

/** The one-line connection status at the top of the drawer; `lit` lights the status gem. */
export function connectionSummary(t: { controllerConnected: boolean; rttMs: number; mouseMode: boolean }): { lit: boolean; text: string } {
  if (t.controllerConnected) return { lit: true, text: `iPhone connected · ${Math.round(t.rttMs)} ms` };
  return { lit: false, text: t.mouseMode ? 'Mouse' : 'No controller' };
}

export const ADVANCED_STORAGE_KEY = 'prism_cleave_settings_advanced';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

/** "Avanzate" starts closed; afterwards it reopens the way the player left it. */
export function readAdvancedOpen(store: KeyValueStore | null | undefined): boolean {
  try {
    return store?.getItem(ADVANCED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeAdvancedOpen(store: KeyValueStore | null | undefined, open: boolean): void {
  try {
    store?.setItem(ADVANCED_STORAGE_KEY, open ? '1' : '0');
  } catch {
    // storage may be unavailable (private mode): the disclosure still works for this session
  }
}
