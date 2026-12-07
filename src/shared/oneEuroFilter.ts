/**
 * 1€ Filter (Casiez, Roussel, Vogel — CHI 2012)
 * Adaptive low-pass filter: heavy smoothing when still (zero jitter),
 * near-zero lag during fast wrist slashes.
 */

class LowPassFilter {
  private y: number | null = null;
  private s = 0;

  filter(value: number, alpha: number): number {
    if (this.y === null) {
      this.y = value;
      this.s = value;
      return value;
    }
    const result = alpha * value + (1 - alpha) * this.s;
    this.y = value;
    this.s = result;
    return result;
  }

  hasLast(): boolean {
    return this.y !== null;
  }

  lastRaw(): number {
    return this.y ?? 0;
  }

  reset(): void {
    this.y = null;
    this.s = 0;
  }
}

export interface OneEuroParams {
  /** Minimum cutoff frequency in Hz (lower = smoother when still, default ~1.2) */
  minCutoff: number;
  /** Speed coefficient (higher = less lag during fast motion, default ~0.04) */
  beta: number;
  /** Derivative cutoff frequency in Hz (default 1.0) */
  dCutoff: number;
}

export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xFilter = new LowPassFilter();
  private dxFilter = new LowPassFilter();
  private lastTimeSec: number | null = null;

  constructor(params: Partial<OneEuroParams> = {}) {
    this.minCutoff = params.minCutoff ?? 1.2;
    this.beta = params.beta ?? 0.04;
    this.dCutoff = params.dCutoff ?? 1.0;
  }

  setParams(params: Partial<OneEuroParams>): void {
    if (params.minCutoff !== undefined) this.minCutoff = Math.max(0.05, params.minCutoff);
    if (params.beta !== undefined) this.beta = Math.max(0, params.beta);
    if (params.dCutoff !== undefined) this.dCutoff = Math.max(0.1, params.dCutoff);
  }

  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTimeSec = null;
  }

  private alpha(cutoff: number, dtSec: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dtSec);
  }

  filter(value: number, timestampSec: number): number {
    let dtSec = 1 / 60;
    if (this.lastTimeSec !== null) {
      const rawDt = timestampSec - this.lastTimeSec;
      if (rawDt > 0.0005 && rawDt < 0.5) {
        dtSec = rawDt;
      } else if (rawDt >= 0.5) {
        this.reset();
      }
    }
    this.lastTimeSec = timestampSec;

    const dValue = this.xFilter.hasLast() ? (value - this.xFilter.lastRaw()) / dtSec : 0;
    const edValue = this.dxFilter.filter(dValue, this.alpha(this.dCutoff, dtSec));
    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.xFilter.filter(value, this.alpha(cutoff, dtSec));
  }
}

export class OneEuroFilter2D {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;

  constructor(params: Partial<OneEuroParams> = {}) {
    this.fx = new OneEuroFilter(params);
    this.fy = new OneEuroFilter(params);
  }

  setParams(params: Partial<OneEuroParams>): void {
    this.fx.setParams(params);
    this.fy.setParams(params);
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }

  filter(x: number, y: number, timestampSec: number): { x: number; y: number } {
    return {
      x: this.fx.filter(x, timestampSec),
      y: this.fy.filter(y, timestampSec),
    };
  }
}
