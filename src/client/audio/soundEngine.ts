/**
 * Procedural Web Audio synthesizer for PRISM CLEAVE & controller feedback.
 * Zero external MP3s, near-zero latency (~5ms).
 */

import type { GeodeKind, RelicPowerKind } from '../games/fruitNinja/types.js';

const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private silentBuf: AudioBuffer | null = null;
  private muted = false;
  private lastWhooshMs = 0;
  private stateListeners = new Set<(state: AudioContextState) => void>();

  subscribeState(cb: (state: AudioContextState) => void): () => void {
    this.stateListeners.add(cb);
    if (this.ctx) cb(this.ctx.state);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  private notifyState(): void {
    if (!this.ctx) return;
    const state = this.ctx.state;
    for (const cb of this.stateListeners) {
      cb(state);
    }
  }

  isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  isBlocked(): boolean {
    return !this.muted && this.ctx !== null && this.ctx.state !== 'running';
  }

  /** Creates/recovers the AudioContext synchronously and notifies state listeners immediately. */
  private ensureContext(): AudioContext | null {
    if (typeof navigator !== 'undefined') {
      try {
        const nav = navigator as Navigator & { audioSession?: { type: string } };
        if (nav.audioSession && nav.audioSession.type !== 'playback') {
          nav.audioSession.type = 'playback';
        }
      } catch {
        // ignore unsupported browsers
      }
    }

    if (this.ctx && this.ctx.state === 'closed') {
      this.ctx.onstatechange = null;
      this.ctx = null;
      this.noiseBuf = null;
      this.silentBuf = null;
    }

    if (!this.ctx) {
      if (typeof window === 'undefined') return null;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.noiseBuf = this.createNoiseBuffer(this.ctx);
      this.silentBuf = this.ctx.createBuffer(1, 1, 22050);
      this.ctx.onstatechange = () => this.notifyState();
      this.notifyState();
    }

    return this.ctx;
  }

  /**
   * Non-blocking check/resume safe on initial page load (outside a user gesture).
   * Immediately exposes `'suspended'` state instead of awaiting a hanging `resume()` promise.
   */
  probe(): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    try {
      void ctx
        .resume()
        .then(() => this.notifyState())
        .catch(() => {});
    } catch {
      // ignore autoplay block
    }
    return false;
  }

  async unlock(timeoutMs = 300): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    if (ctx.state !== 'running') {
      try {
        if (this.silentBuf) {
          const src = ctx.createBufferSource();
          src.buffer = this.silentBuf;
          src.connect(ctx.destination);
          src.start(0);
        }
      } catch {
        // ignore silent tick error
      }
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const resumePromise = Promise.resolve(ctx.resume());
        void resumePromise.then(() => this.notifyState()).catch(() => {});
        await Promise.race([
          resumePromise,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, Math.max(0, timeoutMs));
          }),
        ]);
      } catch {
        // autoplay policy blocked resume
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    }

    if (!this.ctx) return false;
    this.notifyState();
    return this.ctx.state === 'running';
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  dispose(): void {
    this.stateListeners.clear();
    if (this.ctx) {
      this.ctx.onstatechange = null;
      try {
        void this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
    this.noiseBuf = null;
    this.silentBuf = null;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.5);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private ensureReady(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.probe();
      return this.ctx && this.ctx.state === 'running' ? this.ctx : null;
    }
    if (this.ctx.state !== 'running') {
      try {
        void this.ctx
          .resume()
          .then(() => this.notifyState())
          .catch(() => {});
      } catch {
        // ignore
      }
      return null;
    }
    return this.ctx;
  }

  playWhoosh(intensity = 0.7): void {
    const nowMs = performance.now();
    if (nowMs - this.lastWhooshMs < 155) return;
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuf) return;
    this.lastWhooshMs = nowMs;

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.4;
    const startFreq = 450 + Math.min(1, intensity) * 400;
    filter.frequency.setValueAtTime(startFreq, t);
    filter.frequency.exponentialRampToValueAtTime(startFreq * 2.7, t + 0.06);
    filter.frequency.exponentialRampToValueAtTime(280, t + 0.16);

    const gain = ctx.createGain();
    const peak = 0.08 + Math.min(1, intensity) * 0.12;
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.17);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.18);
  }

  playSlice(comboIndex = 0, intensity = 1): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const clampedIntensity = Math.max(0.72, Math.min(1.18, intensity));
    const pitchMult = (1 + Math.min(comboIndex, 6) * 0.08) * (0.94 + (clampedIntensity - 0.72) * 0.28);

    // Crystal shatter: sharp glassy impact + cascading high-Q resonant shard chimes
    const impact = ctx.createBufferSource();
    impact.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3200 + clampedIntensity * 450, t);
    const ig = ctx.createGain();
    ig.gain.setValueAtTime(0.24 * clampedIntensity, t);
    ig.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    impact.connect(hp);
    hp.connect(ig);
    ig.connect(ctx.destination);
    impact.start(t);
    impact.stop(t + 0.1);

    const shardFreqs = [1980, 2640, 3520, 4698, 5880];
    for (let i = 0; i < shardFreqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      const delay = i * 0.014 + Math.random() * 0.012;
      const start = t + delay;
      const f = (shardFreqs[i] ?? 2640) * pitchMult * (0.94 + Math.random() * 0.12);
      osc.frequency.setValueAtTime(f, start);
      osc.frequency.exponentialRampToValueAtTime(f * 0.96, start + 0.24);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime((0.1 * clampedIntensity) / (1 + i * 0.22), start + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.22 + i * 0.03);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.28 + i * 0.03);
    }
  }

  playCombo(count: number): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = Math.min(3, Math.max(2, count - 1));
    const baseIdx = Math.min(PENTATONIC_HZ.length - notes, Math.max(0, count - 3));

    for (let i = 0; i < notes; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const freq = PENTATONIC_HZ[baseIdx + i] ?? 880;
      const start = t + i * 0.055;
      osc.frequency.setValueAtTime(freq, start);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.18, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.34);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    }
  }

  playBombExplode(): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;

    // Deep sub boom
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.55);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, t);
    lp.frequency.exponentialRampToValueAtTime(80, t + 0.55);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.38, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);

    osc.connect(lp);
    lp.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.62);

    // Explosion crackle
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const nlp = ctx.createBiquadFilter();
    nlp.type = 'lowpass';
    nlp.frequency.setValueAtTime(1800, t);
    nlp.frequency.exponentialRampToValueAtTime(160, t + 0.45);

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.35, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.48);

    noise.connect(nlp);
    nlp.connect(ng);
    ng.connect(ctx.destination);
    noise.start(t);
    noise.stop(t + 0.5);
  }

  playMiss(): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(115, t + 0.22);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  playCalibrate(): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, t);
    osc.frequency.setValueAtTime(990, t + 0.06);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  playGameStart(): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const t = ctx.currentTime;
    // Taiko + bright dojo ring
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(185, t);
    osc.frequency.exponentialRampToValueAtTime(68, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);

    const bell = ctx.createOscillator();
    bell.type = 'triangle';
    bell.frequency.setValueAtTime(784, t + 0.03);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.16, t + 0.03);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    bell.connect(bg);
    bg.connect(ctx.destination);
    bell.start(t + 0.03);
    bell.stop(t + 0.45);
  }

  playGeodeSpawn(): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Deep resonant mineral hum + crystalline shimmer
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(165, t);
    sub.frequency.exponentialRampToValueAtTime(124, t + 0.44);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, t);
    sg.gain.linearRampToValueAtTime(0.24, t + 0.04);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.46);
    sub.connect(sg);
    sg.connect(ctx.destination);
    sub.start(t);
    sub.stop(t + 0.48);

    for (const [freq, delay, amp] of [
      [330, 0.02, 0.14],
      [990, 0.07, 0.09],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + delay);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t + delay);
      g.gain.linearRampToValueAtTime(amp, t + delay + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + delay + 0.36);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t + delay);
      osc.stop(t + delay + 0.38);
    }
  }

  playGeodeFocusHit(hitCount: number): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;

    // Crisp rocky chip burst
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(2200 + Math.min(hitCount, 24) * 90, t);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.2, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.09);

    // Ascending 2-octave pentatonic crystal chime
    const ladder = [...PENTATONIC_HZ, ...PENTATONIC_HZ.map((f) => f * 2)];
    const idx = Math.min(ladder.length - 1, Math.max(0, hitCount - 1));
    const freq = ladder[idx] ?? 880;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.03, t + 0.14);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.001, t);
    og.gain.linearRampToValueAtTime(0.16, t + 0.006);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    osc.connect(og);
    og.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  playGeodeShatter(kind: GeodeKind): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;

    // Low-mid rock fracture crack
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(920, t);
    bp.frequency.exponentialRampToValueAtTime(240, t + 0.28);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.32, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(ctx.destination);
    noise.start(t);
    noise.stop(t + 0.34);

    // Harmonic crystal chord
    const chord =
      kind === 'geode_relic'
        ? [440.0, 554.37, 659.25, 880.0]
        : [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      const start = t + i * 0.022;
      osc.frequency.setValueAtTime(freq, start);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.13 / (1 + i * 0.15), start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.45);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.47);
    });
  }

  playPowerUp(effect: RelicPowerKind): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const t = ctx.currentTime;

    if (effect === 'slow_mo') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, t);
      osc.frequency.exponentialRampToValueAtTime(210, t + 0.42);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.46);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.48);

      const ping = ctx.createOscillator();
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(1318.5, t + 0.04);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.12, t + 0.04);
      pg.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      ping.connect(pg);
      pg.connect(ctx.destination);
      ping.start(t + 0.04);
      ping.stop(t + 0.38);
      return;
    }

    if (effect === 'reset_lives' || effect === 'time_bonus') {
      const arp = [523.25, 659.25, 783.99, 1046.5];
      arp.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        const start = t + i * 0.055;
        osc.frequency.setValueAtTime(freq, start);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.16, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.32);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.34);
      });
      return;
    }

    // Bright rising dual-oscillator prismatic swell
    for (const [f0, f1, type] of [
      [392.0, 783.99, 'triangle'],
      [587.33, 1174.66, 'sine'],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + 0.28);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.13, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  }
}
