import { clamp } from '../../shared/math.js';
import {
  FB_FLAG_BONUS_FRUIT,
  FB_FLAG_CRITICAL,
  FB_FLAG_DOUBLE_POINTS,
  FB_FLAG_FRENZY,
  FB_FLAG_SHELL_CHIP,
  FB_FLAG_SLOW_MO,
  FB_FLAG_WIDE_BLADE,
  FEEDBACK_BOMB,
  FEEDBACK_CALIBRATED,
  FEEDBACK_COMBO,
  FEEDBACK_GAME_OVER,
  FEEDBACK_GAME_START,
  FEEDBACK_GEODE_HIT,
  FEEDBACK_GEODE_SHATTER,
  FEEDBACK_GEODE_SPAWN,
  FEEDBACK_MISS,
  FEEDBACK_POWER_UP,
  FEEDBACK_SLICE,
  FEEDBACK_STAGE_UP,
  FEEDBACK_WHOOSH,
  FRUIT_WEIGHT_HEAVY,
  FRUIT_WEIGHT_LIGHT,
  FRUIT_WEIGHT_MEDIUM,
  FRUIT_WEIGHT_UI,
  GEODE_CODE_SWARM,
  POWER_CODE_COMBO_EXTEND,
  POWER_CODE_DOUBLE_POINTS,
  POWER_CODE_FRENZY,
  POWER_CODE_RESET_LIVES,
  POWER_CODE_SLOW_MO,
  POWER_CODE_TIME_BONUS,
  POWER_CODE_WIDE_BLADE,
  type FeedbackPacket,
} from '../../shared/protocol.js';

export type HapticStrength = 'subtle' | 'normal' | 'strong';
export type LocalGestureKind = 'arm' | 'sheathe' | 'recenter' | 'uiTap';
export type HapticCapability = 'native-bridge' | 'vibrate' | 'ios-switch' | 'none';

export interface HapticContext {
  chain?: number;
  motionBoost?: number;
  strength?: HapticStrength;
}

export interface SynthesizedHaptic {
  pattern: number[];
  priority: 0 | 1 | 2 | 3 | 4;
  totalMs: number;
  minRepeatGapMs: number;
}

const STRENGTH_SCALE: Record<HapticStrength, number> = {
  subtle: 0.7,
  normal: 1.0,
  strong: 1.35,
};

function scalePattern(raw: number[], strength: HapticStrength, gapScale = 1): number[] {
  const pulseScale = STRENGTH_SCALE[strength];
  return raw.map((ms, idx) => {
    if (idx % 2 === 0) {
      return Math.round(clamp(ms * pulseScale, 6, 160));
    }
    return Math.round(Math.max(14, ms * gapScale));
  });
}

function finalizeHaptic(
  rawPattern: number[],
  priority: SynthesizedHaptic['priority'],
  minRepeatGapMs: number,
  strength: HapticStrength,
  gapScale = 1,
): SynthesizedHaptic {
  const pattern = scalePattern(rawPattern, strength, gapScale);
  const totalMs = pattern.reduce((sum, v) => sum + v, 0);
  return { pattern, priority, totalMs, minRepeatGapMs };
}

function synthesizeSlicePattern(fb: FeedbackPacket, ctx: HapticContext, strength: HapticStrength): SynthesizedHaptic {
  const intensity = clamp(fb.intensity, 0.25, 1.35);
  const motionBoost = clamp(ctx.motionBoost ?? 0, 0, 1);
  const flags = fb.flags ?? 0;
  const detail = fb.detail ?? 1;
  const chain = ctx.chain ?? 0;

  const t = clamp((intensity - 0.25) / 1.1, 0, 1);
  const boostFactor = 1 + motionBoost * 0.2;

  let minBase = 13;
  let maxBase = 24;
  if (detail === FRUIT_WEIGHT_LIGHT) {
    minBase = 9;
    maxBase = 17;
  } else if (detail === FRUIT_WEIGHT_HEAVY) {
    minBase = 19;
    maxBase = 33;
  } else if (detail === FRUIT_WEIGHT_UI) {
    minBase = 12;
    maxBase = 20;
  }

  let base = (minBase + (maxBase - minBase) * t) * boostFactor;
  if ((flags & FB_FLAG_WIDE_BLADE) !== 0) base *= 1.22;

  let gapScale = 1;
  if ((flags & FB_FLAG_SLOW_MO) !== 0) gapScale = 1.45;
  else if ((flags & FB_FLAG_FRENZY) !== 0) gapScale = 0.82;

  const isHeavy = detail === FRUIT_WEIGHT_HEAVY;
  const isCritical = (flags & FB_FLAG_CRITICAL) !== 0;
  const isBonusFruit = (flags & FB_FLAG_BONUS_FRUIT) !== 0;
  const hasDoublePoints = (flags & FB_FLAG_DOUBLE_POINTS) !== 0;

  const pulses: number[] = [base];
  if (isHeavy || isCritical || isBonusFruit) {
    const gap = isCritical ? 16 : 20;
    const echo = isCritical ? base * 0.65 + 4 : isHeavy ? base * 0.56 : base * 0.52;
    pulses.push(gap, echo);
  }
  if ((hasDoublePoints || chain >= 5) && pulses.length < 5) {
    pulses.push(18, clamp(8 + t * 5, 8, 14));
  }

  return finalizeHaptic(pulses, 2, 24, strength, gapScale);
}

function synthesizePowerUpPattern(detail: number, strength: HapticStrength): SynthesizedHaptic {
  let raw: number[];
  switch (detail) {
    case POWER_CODE_SLOW_MO:
      raw = [24, 28, 18, 52, 14, 82, 12];
      break;
    case POWER_CODE_FRENZY:
      raw = [14, 26, 18, 20, 22, 16, 30];
      break;
    case POWER_CODE_DOUBLE_POINTS:
      raw = [20, 32, 34, 44, 20, 32, 34];
      break;
    case POWER_CODE_RESET_LIVES:
      raw = [18, 44, 26, 44, 38];
      break;
    case POWER_CODE_TIME_BONUS:
      raw = [16, 36, 16, 36, 30];
      break;
    case POWER_CODE_WIDE_BLADE:
      raw = [14, 18, 44, 22, 22];
      break;
    case POWER_CODE_COMBO_EXTEND:
      raw = [14, 22, 18, 22, 24, 22, 30];
      break;
    default:
      raw = [20, 28, 32, 28, 40];
      break;
  }
  return finalizeHaptic(raw, 4, 120, strength);
}

export function synthesizeFeedbackHaptic(
  fb: FeedbackPacket,
  ctx: HapticContext = {},
): SynthesizedHaptic | null {
  const strength = ctx.strength ?? 'normal';
  const intensity = clamp(fb.intensity, 0.25, 1.5);
  const motionBoost = clamp(ctx.motionBoost ?? 0, 0, 1);
  const detail = fb.detail ?? 0;
  const flags = fb.flags ?? 0;

  switch (fb.kind) {
    case FEEDBACK_SLICE:
      return synthesizeSlicePattern(fb, ctx, strength);

    case FEEDBACK_WHOOSH: {
      const dur = (7 + clamp(intensity, 0.25, 1.0) * 6) * (1 + motionBoost * 0.15);
      if ((flags & FB_FLAG_WIDE_BLADE) !== 0) {
        return finalizeHaptic([8, 18, 12], 0, 140, strength);
      }
      if ((flags & FB_FLAG_SLOW_MO) !== 0) {
        return finalizeHaptic([11, 28, 8], 0, 140, strength);
      }
      return finalizeHaptic([dur], 0, 140, strength);
    }

    case FEEDBACK_COMBO: {
      const count = clamp(detail > 0 ? detail : 3, 2, 6);
      const raw: number[] = [];
      for (let i = 0; i < count; i++) {
        const pulse = 10 + i * 4.5 + clamp(intensity, 0.4, 1.5) * 3;
        raw.push(pulse);
        if (i < count - 1) {
          raw.push(Math.max(16, 34 - i * 3));
        }
      }
      if ((flags & FB_FLAG_DOUBLE_POINTS) !== 0) {
        raw.push(28, 36);
      }
      const gapScale = (flags & FB_FLAG_SLOW_MO) !== 0 ? 1.35 : 1;
      return finalizeHaptic(raw, 3, 60, strength, gapScale);
    }

    case FEEDBACK_GEODE_SPAWN:
      return finalizeHaptic([16, 48, 22], 0, 200, strength);

    case FEEDBACK_GEODE_HIT: {
      const hits = Math.max(1, detail);
      if (hits === 1) {
        return finalizeHaptic([26, 24, 18], 2, 42, strength);
      }
      const punch = 12 + Math.min(hits, 14) * 1.3;
      if ((flags & FB_FLAG_SHELL_CHIP) !== 0) {
        return finalizeHaptic([punch, 18, 22], 2, 42, strength);
      }
      return finalizeHaptic([punch], 2, 42, strength);
    }

    case FEEDBACK_GEODE_SHATTER: {
      if (detail === GEODE_CODE_SWARM) {
        return finalizeHaptic([34, 24, 14, 22, 14, 22, 18, 22, 24], 4, 120, strength);
      }
      const scale = clamp(intensity, 0.7, 1.35);
      return finalizeHaptic([36 * scale, 26, 26 * scale, 20, 48 * scale, 28, 22], 4, 120, strength);
    }

    case FEEDBACK_POWER_UP:
      return synthesizePowerUpPattern(detail, strength);

    case FEEDBACK_BOMB:
      return finalizeHaptic([85, 35, 115, 45, 65, 50, 35], 4, 200, strength);

    case FEEDBACK_MISS: {
      if (detail === 0) {
        return finalizeHaptic([55, 42, 78], 3, 90, strength);
      }
      if (detail === 1) {
        return finalizeHaptic([36, 52, 48], 3, 90, strength);
      }
      return finalizeHaptic([30], 3, 90, strength);
    }

    case FEEDBACK_STAGE_UP:
      return finalizeHaptic([18, 36, 30], 2, 150, strength);

    case FEEDBACK_GAME_START:
      return finalizeHaptic(detail === 1 ? [16, 42, 28] : [24, 34, 40], 3, 150, strength);

    case FEEDBACK_GAME_OVER:
      return finalizeHaptic([32, 48, 24, 58, 42], 3, 200, strength);

    case FEEDBACK_CALIBRATED:
      return finalizeHaptic([10, 24, 12], 1, 80, strength);

    default:
      return null;
  }
}

export function synthesizeGestureHaptic(
  kind: LocalGestureKind,
  strength: HapticStrength = 'normal',
): SynthesizedHaptic {
  switch (kind) {
    case 'arm':
      return finalizeHaptic([14], 1, 20, strength);
    case 'sheathe':
      return finalizeHaptic([8], 1, 20, strength);
    case 'recenter':
      return finalizeHaptic([10, 26, 12], 1, 50, strength);
    case 'uiTap':
      return finalizeHaptic([10], 1, 20, strength);
  }
}

export class HapticArbiter {
  private activeUntilMs = 0;
  private activePriority = -1;
  private lastByKind = new Map<string, number>();

  canFire(eventKey: string | number, synth: SynthesizedHaptic, nowMs: number): boolean {
    const key = String(eventKey);
    const lastAt = this.lastByKind.get(key);
    if (lastAt !== undefined && nowMs - lastAt < synth.minRepeatGapMs) {
      return false;
    }
    if (nowMs < this.activeUntilMs && synth.priority < this.activePriority) {
      return false;
    }

    const lockMs = synth.priority === 4 ? synth.totalMs : Math.min(synth.totalMs, 420);
    this.activeUntilMs = nowMs + lockMs;
    this.activePriority = synth.priority;
    this.lastByKind.set(key, nowMs);
    return true;
  }

  reset(): void {
    this.activeUntilMs = 0;
    this.activePriority = -1;
    this.lastByKind.clear();
  }
}

interface WebkitHapticsHandler {
  postMessage: (msg: unknown) => void;
}

function getNativeHapticsHandler(): WebkitHapticsHandler | null {
  if (typeof window === 'undefined') return null;
  const wk = (
    window as unknown as {
      webkit?: { messageHandlers?: { haptics?: WebkitHapticsHandler } };
    }
  ).webkit;
  const handler = wk?.messageHandlers?.haptics;
  return handler && typeof handler.postMessage === 'function' ? handler : null;
}

function isIosTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  const maxTouch = typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;
  return /Macintosh/i.test(ua) && maxTouch > 1;
}

export function detectHapticCapability(): HapticCapability {
  if (getNativeHapticsHandler()) {
    return 'native-bridge';
  }
  if (typeof navigator === 'undefined') return 'none';
  if (!isIosTouchDevice() && typeof navigator.vibrate === 'function') {
    return 'vibrate';
  }
  if (isIosTouchDevice() && typeof document !== 'undefined') {
    return 'ios-switch';
  }
  return 'none';
}

const IOS_SWITCH_ID = '__prism_haptic_sw';

export class HapticsEngine {
  private capability: HapticCapability;
  private arbiter = new HapticArbiter();
  private enabled = true;
  private strength: HapticStrength = 'normal';
  private switchInput: HTMLInputElement | null = null;
  private switchLabel: HTMLLabelElement | null = null;

  constructor(options?: { enabled?: boolean; strength?: HapticStrength }) {
    this.capability = detectHapticCapability();
    if (options?.enabled !== undefined) this.enabled = options.enabled;
    if (options?.strength !== undefined) this.strength = options.strength;
  }

  getCapability(): HapticCapability {
    return this.capability;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getStrength(): HapticStrength {
    return this.strength;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.cancelActive();
    }
  }

  setStrength(strength: HapticStrength): void {
    this.strength = strength;
  }

  playFeedback(fb: FeedbackPacket, ctx?: Omit<HapticContext, 'strength'>): boolean {
    if (!this.enabled || this.capability === 'none') return false;
    if (this.capability === 'ios-switch') return false;
    const synth = synthesizeFeedbackHaptic(fb, { ...ctx, strength: this.strength });
    if (!synth) return false;
    return this.dispatch(`fb:${fb.kind}`, synth);
  }

  playGesture(kind: LocalGestureKind): boolean {
    if (!this.enabled || this.capability === 'none') return false;
    const synth = synthesizeGestureHaptic(kind, this.strength);
    return this.dispatch(`gesture:${kind}`, synth);
  }

  testPulse(): boolean {
    if (!this.enabled || this.capability === 'none') return false;
    if (this.capability === 'ios-switch') {
      return this.clickSwitch();
    }
    const synth = synthesizeFeedbackHaptic(
      { kind: FEEDBACK_SLICE, intensity: 0.9, detail: FRUIT_WEIGHT_MEDIUM, flags: 0 },
      { strength: this.strength },
    );
    if (!synth) return false;
    return this.execute('test:slice', synth);
  }

  dispose(): void {
    this.cancelActive();
    if (this.switchLabel && this.switchLabel.parentNode) {
      this.switchLabel.parentNode.removeChild(this.switchLabel);
    }
    if (this.switchInput && this.switchInput.parentNode) {
      this.switchInput.parentNode.removeChild(this.switchInput);
    }
    this.switchLabel = null;
    this.switchInput = null;
  }

  private cancelActive(): void {
    this.arbiter.reset();
    if (this.capability === 'vibrate') {
      try {
        navigator.vibrate?.(0);
      } catch {
        // ignore
      }
    }
  }

  private dispatch(key: string, synth: SynthesizedHaptic): boolean {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this.arbiter.canFire(key, synth, nowMs)) return false;
    return this.execute(key, synth);
  }

  private execute(key: string, synth: SynthesizedHaptic): boolean {
    if (this.capability === 'native-bridge') {
      const handler = getNativeHapticsHandler();
      if (!handler) return false;
      try {
        handler.postMessage({
          kind: key,
          pattern: synth.pattern,
          priority: synth.priority,
          totalMs: synth.totalMs,
        });
        return true;
      } catch {
        return false;
      }
    }

    if (this.capability === 'vibrate') {
      try {
        const ok = navigator.vibrate?.(synth.pattern);
        return ok !== false;
      } catch {
        return false;
      }
    }

    if (this.capability === 'ios-switch') {
      return this.clickSwitch();
    }

    return false;
  }

  private ensureIosSwitch(): HTMLLabelElement | null {
    if (this.switchLabel && this.switchInput) return this.switchLabel;
    if (typeof document === 'undefined' || !document.body) return null;

    const existingInput = document.getElementById(IOS_SWITCH_ID) as HTMLInputElement | null;
    const existingLabel = document.querySelector(`label[for="${IOS_SWITCH_ID}"]`) as HTMLLabelElement | null;
    if (existingInput && existingLabel) {
      this.switchInput = existingInput;
      this.switchLabel = existingLabel;
      return existingLabel;
    }

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = IOS_SWITCH_ID;
    input.setAttribute('switch', '');
    input.style.display = 'none';
    input.setAttribute('aria-hidden', 'true');
    input.tabIndex = -1;

    const label = document.createElement('label');
    label.htmlFor = IOS_SWITCH_ID;
    label.style.display = 'none';
    label.setAttribute('aria-hidden', 'true');

    document.body.appendChild(input);
    document.body.appendChild(label);
    this.switchInput = input;
    this.switchLabel = label;
    return label;
  }

  private clickSwitch(): boolean {
    const label = this.ensureIosSwitch();
    if (!label) return false;
    try {
      label.click();
      return true;
    } catch {
      return false;
    }
  }
}
