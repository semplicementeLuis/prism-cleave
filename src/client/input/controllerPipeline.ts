import {
  clamp,
  createCalibrationBasis,
  projectOrientationToScreen,
  quatIdentity,
  type CalibrationBasis,
  type Quat,
} from '../../shared/math.js';
import { OneEuroFilter2D } from '../../shared/oneEuroFilter.js';
import { FLAG_HOLD_MODE, FLAG_RECENTER, FLAG_TOUCH_DOWN, type SensorPacket } from '../../shared/protocol.js';

export interface TuningConfig {
  /** Horizontal half-FOV in degrees (e.g. 28 => ±28° covers full screen width) */
  halfFovXDeg: number;
  /** 1€ Filter minimum cutoff (Hz): lower = steadier still cursor */
  minCutoff: number;
  /** 1€ Filter speed slope (normalized coords): higher = less lag on fast slashes */
  beta: number;
  /** Normalized screen-widths/sec threshold for auto-slash */
  slashSpeedThreshold: number;
  /** Allow testing with PC mouse/trackpad when toggled or no iPhone is active */
  mouseMode: boolean;
}

export const DEFAULT_TUNING: TuningConfig = {
  halfFovXDeg: 28,
  minCutoff: 1.6,
  beta: 8.5,
  slashSpeedThreshold: 1.35,
  mouseMode: false,
};

export interface ControllerState {
  connected: boolean;
  calibrated: boolean;
  source: 'iphone' | 'mouse';
  x: number;
  y: number;
  rawX: number;
  rawY: number;
  vx: number;
  vy: number;
  speed: number;
  isSlashing: boolean;
  touchDown: boolean;
  holdMode: boolean;
  quaternion: Quat;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  angularSpeedDeg: number;
  linearAccelMag: number;
  lastPacketAtMs: number;
}

export class ControllerPipeline {
  private filter = new OneEuroFilter2D({
    minCutoff: DEFAULT_TUNING.minCutoff,
    beta: DEFAULT_TUNING.beta,
    dCutoff: 1.0,
  });
  private tuning: TuningConfig = { ...DEFAULT_TUNING };
  private basis: CalibrationBasis | null = null;
  private lastQuat: Quat = quatIdentity();
  private lastScreenAspect = 16 / 9;

  private prevX = 0.5;
  private prevY = 0.5;
  private prevTimeSec = 0;
  private lastPhoneFovX = 0;

  public state: ControllerState = {
    connected: false,
    calibrated: false,
    source: 'iphone',
    x: 0.5,
    y: 0.5,
    rawX: 0.5,
    rawY: 0.5,
    vx: 0,
    vy: 0,
    speed: 0,
    isSlashing: false,
    touchDown: false,
    holdMode: false,
    quaternion: quatIdentity(),
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    angularSpeedDeg: 0,
    linearAccelMag: 0,
    lastPacketAtMs: 0,
  };

  setAspect(aspect: number): void {
    if (aspect > 0.3 && aspect < 4) {
      this.lastScreenAspect = aspect;
    }
  }

  setTuning(partial: Partial<TuningConfig>): void {
    this.tuning = { ...this.tuning, ...partial };
    this.filter.setParams({
      minCutoff: this.tuning.minCutoff,
      beta: this.tuning.beta,
    });
  }

  getTuning(): TuningConfig {
    return { ...this.tuning };
  }

  setConnected(connected: boolean): void {
    this.state.connected = connected;
    if (!connected) {
      this.basis = null;
      this.state.calibrated = false;
      this.state.isSlashing = false;
      this.state.speed = 0;
      this.filter.reset();
    }
  }

  recenter(): void {
    this.basis = createCalibrationBasis(this.lastQuat);
    this.state.calibrated = true;
    this.filter.reset();
    this.prevX = 0.5;
    this.prevY = 0.5;
    this.state.x = 0.5;
    this.state.y = 0.5;
    this.state.rawX = 0.5;
    this.state.rawY = 0.5;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.speed = 0;
    this.state.isSlashing = false;
  }

  /**
   * Process incoming binary iPhone sensor sample.
   * Returns true if a recenter event occurred on this packet.
   */
  ingestSensorPacket(pkt: SensorPacket, nowMs: number): boolean {
    const q: Quat = { x: pkt.qx, y: pkt.qy, z: pkt.qz, w: pkt.qw };
    this.lastQuat = q;
    this.state.quaternion = q;
    this.state.connected = true;
    this.state.lastPacketAtMs = nowMs;

    // Sync sensitivity slider if changed from iPhone
    if (pkt.halfFovXDeg >= 12 && pkt.halfFovXDeg <= 60 && Math.abs(pkt.halfFovXDeg - this.lastPhoneFovX) > 0.25) {
      this.lastPhoneFovX = pkt.halfFovXDeg;
      this.tuning.halfFovXDeg = pkt.halfFovXDeg;
    }

    const touchDown = (pkt.flags & FLAG_TOUCH_DOWN) !== 0;
    const holdMode = (pkt.flags & FLAG_HOLD_MODE) !== 0;
    const recenterReq = (pkt.flags & FLAG_RECENTER) !== 0;

    this.state.touchDown = touchDown;
    this.state.holdMode = holdMode;

    let didRecenter = false;
    if (!this.basis || recenterReq) {
      this.recenter();
      didRecenter = true;
    }

    if (this.tuning.mouseMode) {
      return didRecenter;
    }

    this.state.source = 'iphone';

    // Maintain 1:1 isotropic physical-to-pixel movement across screen aspect ratio
    const halfFovX = this.tuning.halfFovXDeg;
    const halfFovY = clamp(halfFovX / this.lastScreenAspect, 10, 45);

    const proj = projectOrientationToScreen(q, this.basis!, halfFovX, halfFovY);
    const rawX = clamp(proj.x, -0.05, 1.05);
    const rawY = clamp(proj.y, -0.05, 1.05);

    const nowSec = nowMs * 0.001;
    const filtered = this.filter.filter(rawX, rawY, nowSec);
    const x = clamp(filtered.x, 0, 1);
    const y = clamp(filtered.y, 0, 1);

    const dtSec = this.prevTimeSec > 0 ? clamp(nowSec - this.prevTimeSec, 0.004, 0.1) : 1 / 60;
    const vx = (x - this.prevX) / dtSec;
    const vy = (y - this.prevY) / dtSec;
    // Aspect-compensated Euclidean screen speed (in horizontal screen-widths / sec)
    const speed = Math.hypot(vx, vy / this.lastScreenAspect);

    this.prevX = x;
    this.prevY = y;
    this.prevTimeSec = nowSec;

    const angularSpeedDeg = Math.hypot(pkt.rotAlpha, pkt.rotBeta, pkt.rotGamma);

    this.state.rawX = clamp(rawX, 0, 1);
    this.state.rawY = clamp(rawY, 0, 1);
    this.state.x = x;
    this.state.y = y;
    this.state.vx = vx;
    this.state.vy = vy;
    this.state.speed = speed;
    this.state.yawDeg = proj.yawDeg;
    this.state.pitchDeg = proj.pitchDeg;
    this.state.rollDeg = proj.rollDeg;
    this.state.angularSpeedDeg = angularSpeedDeg;
    this.state.linearAccelMag = pkt.linAccelMag;

    if (holdMode) {
      // In Hold-to-Slash mode, blade cuts while thumb is pressed and moving at least gently
      this.state.isSlashing = touchDown && (speed > 0.22 || angularSpeedDeg > 35);
    } else {
      // Auto-slash with clean immediate hysteresis (zero artificial hold timer when hand stops)
      const enterSlash = speed >= this.tuning.slashSpeedThreshold || angularSpeedDeg >= 210;
      const staySlash =
        this.state.isSlashing &&
        (speed >= this.tuning.slashSpeedThreshold * 0.55 || angularSpeedDeg >= 120);
      this.state.isSlashing = enterSlash || staySlash;
    }

    return didRecenter;
  }

  /**
   * Decays stale velocity and slash state when no fresh mouse/sensor input arrived recently.
   */
  tick(nowMs: number): void {
    if (this.state.lastPacketAtMs <= 0) return;
    const staleThresholdMs = this.state.source === 'mouse' ? 45 : 90;
    if (nowMs - this.state.lastPacketAtMs > staleThresholdMs) {
      this.state.vx = 0;
      this.state.vy = 0;
      this.state.speed = 0;
      this.state.isSlashing = false;
    }
  }

  /**
   * Optional PC mouse/trackpad input for quick testing without picking up the phone.
   */
  ingestMouse(
    normX: number,
    normY: number,
    isDown: boolean,
    nowMs: number,
    isPointerDownStart = false,
  ): void {
    if (!this.tuning.mouseMode) return;
    const nowSec = nowMs * 0.001;
    const x = clamp(normX, 0, 1);
    const y = clamp(normY, 0, 1);

    let vx = 0;
    let vy = 0;
    let speed = 0;

    if (!isPointerDownStart && this.prevTimeSec > 0) {
      const dtSec = clamp(nowSec - this.prevTimeSec, 0.004, 0.1);
      vx = (x - this.prevX) / dtSec;
      vy = (y - this.prevY) / dtSec;
      speed = Math.hypot(vx, vy / this.lastScreenAspect);
    }

    this.prevX = x;
    this.prevY = y;
    this.prevTimeSec = nowSec;

    this.state.source = 'mouse';
    this.state.calibrated = true;
    this.state.rawX = x;
    this.state.rawY = y;
    this.state.x = x;
    this.state.y = y;
    this.state.vx = vx;
    this.state.vy = vy;
    this.state.speed = speed;
    this.state.touchDown = isDown;
    this.state.isSlashing = !isPointerDownStart && isDown && speed > 0.22;
    this.state.lastPacketAtMs = nowMs;
  }
}
