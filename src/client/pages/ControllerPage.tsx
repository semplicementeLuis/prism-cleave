import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { quatFromDeviceOrientation } from '../../shared/math.js';
import {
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
  FLAG_HOLD_MODE,
  FLAG_RECENTER,
  FLAG_TOUCH_DOWN,
  GEODE_CODE_SWARM,
  POWER_CODE_COMBO_EXTEND,
  POWER_CODE_DOUBLE_POINTS,
  POWER_CODE_FRENZY,
  POWER_CODE_RESET_LIVES,
  POWER_CODE_SLOW_MO,
  POWER_CODE_TIME_BONUS,
  POWER_CODE_WIDE_BLADE,
  type FeedbackPacket,
  type GameCommandAction,
  type GameStatePayload,
} from '../../shared/protocol.js';
import { SoundEngine } from '../audio/soundEngine.js';
import { RELIC_POWER_SPECS, type RelicPowerKind } from '../games/fruitNinja/types.js';
import {
  HapticsEngine,
  detectHapticCapability,
  type HapticStrength,
} from '../input/hapticsEngine.js';
import { GEM_COLORS, Gem, Icon } from '../ui/crystal.js';
import {
  CHAIN_WINDOW_MS,
  EMPTY_CHAIN,
  chainAfterSlice,
  chainBroken,
  chainColor,
  chainTier,
  phaseButton,
  phaseHint,
  type ChainState,
} from '../ui/controllerModel.js';
import {
  ControllerTransport,
  type ControllerTransportStatus,
} from '../net/controllerTransport.js';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

/** The last thing that happened, replayed as a one-shot animation (re-keyed each time). */
interface Fx {
  kind: 'slice' | 'combo' | 'bomb' | 'miss' | 'calib' | 'start';
  key: number;
  chain: number;
  color: string;
}

const SHARDS_SLICE = 7;
const SHARDS_COMBO = 14;

const STORAGE_HAPTICS_ENABLED = 'prism_cleave_haptics_enabled';
const STORAGE_HAPTICS_STRENGTH = 'prism_cleave_haptics_strength';
const STORAGE_PHONE_AUDIO = 'prism_cleave_phone_audio';

const POWER_BY_CODE: Record<number, RelicPowerKind> = {
  [POWER_CODE_SLOW_MO]: 'slow_mo',
  [POWER_CODE_FRENZY]: 'frenzy',
  [POWER_CODE_DOUBLE_POINTS]: 'double_points',
  [POWER_CODE_RESET_LIVES]: 'reset_lives',
  [POWER_CODE_TIME_BONUS]: 'time_bonus',
  [POWER_CODE_WIDE_BLADE]: 'wide_blade',
  [POWER_CODE_COMBO_EXTEND]: 'combo_extend',
};

function readHapticsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_HAPTICS_ENABLED);
    return raw === null ? true : raw !== 'false';
  } catch {
    return true;
  }
}

function readHapticsStrength(): HapticStrength {
  try {
    const raw = localStorage.getItem(STORAGE_HAPTICS_STRENGTH);
    if (raw === 'subtle' || raw === 'normal' || raw === 'strong') return raw;
  } catch {
    // ignore
  }
  return 'normal';
}

function readPhoneAudio(): boolean {
  try {
    return localStorage.getItem(STORAGE_PHONE_AUDIO) === 'true';
  } catch {
    return false;
  }
}

type SensitivityPreset = 'low' | 'medium' | 'high';

const SENSITIVITY_FOV: Record<SensitivityPreset, number> = {
  low: 36,
  medium: 28,
  high: 20,
};

function getInitialRoomFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get('room') ?? '').trim().toUpperCase();
}

function getScreenAngleDeg(): number {
  if (typeof window.screen?.orientation?.angle === 'number') {
    return window.screen.orientation.angle;
  }
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

export function ControllerPage() {
  const hasUrlRoom = Boolean(getInitialRoomFromUrl());
  const [roomId, setRoomId] = useState<string>(getInitialRoomFromUrl);
  const [activated, setActivated] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);
  const [connStatus, setConnStatus] = useState<ControllerTransportStatus>({
    status: 'connecting',
    transport: 'none',
    error: null,
  });
  const [gameState, setGameState] = useState<GameStatePayload>({
    phase: 'menu',
    mode: 'classic',
    score: 0,
    best: 0,
  });

  const [holdMode, setHoldMode] = useState(true);
  const [touchDown, setTouchDown] = useState(false);
  const [sensitivity, setSensitivity] = useState<SensitivityPreset>('medium');
  const [phoneAudio, setPhoneAudio] = useState<boolean>(readPhoneAudio);
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(readHapticsEnabled);
  const [hapticsStrength, setHapticsStrength] = useState<HapticStrength>(readHapticsStrength);
  const [hapticCap] = useState(() => detectHapticCapability());
  const [hapticTestMsg, setHapticTestMsg] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [sendHz, setSendHz] = useState(0);
  const [rippleKey, setRippleKey] = useState(0);
  const [fx, setFx] = useState<Fx | null>(null);
  const [chain, setChain] = useState(0);
  /** Recenter pulses until the player has pressed it once (the PC is showing how). */
  const [recenterTaught, setRecenterTaught] = useState(false);
  const chainRef = useRef<ChainState>(EMPTY_CHAIN);
  const chainTimerRef = useRef<number | null>(null);

  const transportRef = useRef<ControllerTransport | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const hapticsRef = useRef<HapticsEngine | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const holdModeRef = useRef(true);
  const touchDownRef = useRef(false);
  const halfFovRef = useRef(SENSITIVITY_FOV.medium);
  const phoneAudioRef = useRef(phoneAudio);
  const pendingRecenterRef = useRef(false);
  const seqRef = useRef(0);
  const sentCountRef = useRef(0);
  const flushNowRef = useRef<(() => void) | null>(null);

  const motionRef = useRef({ rotAlpha: 0, rotBeta: 0, rotGamma: 0, linAccelMag: 0 });
  const lastOrientQuatRef = useRef({ x: 0, y: 0, z: 0, w: 1 });

  useEffect(() => {
    holdModeRef.current = holdMode;
    flushNowRef.current?.();
  }, [holdMode]);

  useEffect(() => {
    halfFovRef.current = SENSITIVITY_FOV[sensitivity];
    flushNowRef.current?.();
  }, [sensitivity]);

  useEffect(() => {
    phoneAudioRef.current = phoneAudio;
    try {
      localStorage.setItem(STORAGE_PHONE_AUDIO, String(phoneAudio));
    } catch {
      // ignore
    }
  }, [phoneAudio]);

  useEffect(() => {
    const engine = new HapticsEngine({
      enabled: readHapticsEnabled(),
      strength: readHapticsStrength(),
    });
    hapticsRef.current = engine;
    return () => {
      engine.dispose();
      hapticsRef.current = null;
      soundRef.current?.dispose();
      soundRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onGestureUnlock = () => {
      if (phoneAudioRef.current && soundRef.current && !soundRef.current.isRunning()) {
        void soundRef.current.unlock();
      }
    };
    window.addEventListener('pointerdown', onGestureUnlock, true);
    window.addEventListener('touchstart', onGestureUnlock, true);
    return () => {
      window.removeEventListener('pointerdown', onGestureUnlock, true);
      window.removeEventListener('touchstart', onGestureUnlock, true);
    };
  }, []);

  useEffect(() => {
    hapticsRef.current?.setEnabled(hapticsEnabled);
    try {
      localStorage.setItem(STORAGE_HAPTICS_ENABLED, String(hapticsEnabled));
    } catch {
      // ignore
    }
  }, [hapticsEnabled]);

  useEffect(() => {
    hapticsRef.current?.setStrength(hapticsStrength);
    try {
      localStorage.setItem(STORAGE_HAPTICS_STRENGTH, hapticsStrength);
    } catch {
      // ignore
    }
  }, [hapticsStrength]);

  useEffect(() => {
    const preventGesture = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', preventGesture, { passive: false });
    document.addEventListener('gesturechange', preventGesture, { passive: false });
    return () => {
      document.removeEventListener('gesturestart', preventGesture);
      document.removeEventListener('gesturechange', preventGesture);
    };
  }, []);

  const fireFx = (kind: Fx['kind'], color: string) => {
    setFx({ kind, key: Date.now() + Math.random(), chain: chainRef.current.count, color });
  };

  /** The displayed chain follows the model, and fades out on its own once the window closes. */
  const publishChain = (next: ChainState) => {
    chainRef.current = next;
    setChain(next.count);
    if (chainTimerRef.current != null) window.clearTimeout(chainTimerRef.current);
    if (next.count > 0) {
      chainTimerRef.current = window.setTimeout(() => setChain(0), CHAIN_WINDOW_MS);
    }
  };

  useEffect(
    () => () => {
      if (chainTimerRef.current != null) window.clearTimeout(chainTimerRef.current);
    },
    [],
  );

  const acquireWakeLock = async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
        setWakeLockActive(true);
      }
    } catch {
      setWakeLockActive(false);
    }
  };

  useEffect(() => {
    if (!activated || !roomId) return;

    const handleFeedback = (fb: FeedbackPacket) => {
      const m = motionRef.current;
      const motionBoost = Math.min(
        1,
        Math.hypot(m.rotAlpha, m.rotBeta, m.rotGamma) / 420 + m.linAccelMag / 24,
      );

      switch (fb.kind) {
        case FEEDBACK_SLICE: {
          const next = chainAfterSlice(chainRef.current, performance.now());
          publishChain(next);
          fireFx('slice', chainColor(next.count));
          hapticsRef.current?.playFeedback(fb, { chain: next.count, motionBoost });
          if (phoneAudioRef.current) soundRef.current?.playSlice(Math.max(0, next.count - 1), fb.intensity);
          break;
        }
        case FEEDBACK_WHOOSH:
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current) soundRef.current?.playWhoosh(fb.intensity);
          break;
        case FEEDBACK_COMBO:
          fireFx('combo', GEM_COLORS.topaz);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current) {
            soundRef.current?.playCombo(Math.max(3, fb.detail || chainRef.current.count));
          }
          break;
        case FEEDBACK_GEODE_SPAWN:
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current) soundRef.current?.playGeodeSpawn();
          break;
        case FEEDBACK_GEODE_HIT:
          fireFx('slice', GEM_COLORS.amethyst);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current) soundRef.current?.playGeodeFocusHit(Math.max(1, fb.detail ?? 1));
          break;
        case FEEDBACK_GEODE_SHATTER: {
          const isSwarm = (fb.detail ?? 0) === GEODE_CODE_SWARM;
          fireFx('combo', isSwarm ? GEM_COLORS.emerald : GEM_COLORS.topaz);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current) {
            soundRef.current?.playGeodeShatter(isSwarm ? 'geode_swarm' : 'geode_frenzy');
          }
          break;
        }
        case FEEDBACK_POWER_UP: {
          const powerKind = POWER_BY_CODE[fb.detail ?? -1];
          const spec = powerKind ? RELIC_POWER_SPECS[powerKind] : undefined;
          fireFx('combo', spec?.color ?? GEM_COLORS.topaz);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current && powerKind) soundRef.current?.playPowerUp(powerKind);
          break;
        }
        case FEEDBACK_STAGE_UP:
          fireFx('calib', GEM_COLORS.sapphire);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          break;
        case FEEDBACK_BOMB:
          publishChain(chainBroken(chainRef.current));
          fireFx('bomb', GEM_COLORS.ruby);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          if (phoneAudioRef.current) soundRef.current?.playBombExplode();
          break;
        case FEEDBACK_MISS:
          publishChain(chainBroken(chainRef.current));
          fireFx('miss', GEM_COLORS.ruby);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          break;
        case FEEDBACK_CALIBRATED:
          fireFx('calib', GEM_COLORS.ice);
          hapticsRef.current?.playFeedback(fb, { chain: chainRef.current.count, motionBoost });
          break;
        case FEEDBACK_GAME_START:
          publishChain(EMPTY_CHAIN);
          fireFx('start', GEM_COLORS.emerald);
          hapticsRef.current?.playFeedback(fb, { chain: 0, motionBoost });
          break;
        case FEEDBACK_GAME_OVER:
          publishChain(EMPTY_CHAIN);
          fireFx('miss', GEM_COLORS.ruby);
          hapticsRef.current?.playFeedback(fb, { chain: 0, motionBoost });
          break;
        default:
          break;
      }
    };

    // Dev only: replay host feedback from the console, e.g. __ctlFeedback(1) for a slice, 2 combo, 3 bomb.
    if (import.meta.env.DEV) {
      (window as unknown as {
        __ctlFeedback?: (kind: number, intensity?: number, detail?: number, flags?: number) => void;
      }).__ctlFeedback = (kind, intensity = 1, detail = 0, flags = 0) =>
        handleFeedback({ kind, intensity, detail, flags });
    }

    const transport = new ControllerTransport(roomId, {
      onStatus: setConnStatus,
      onFeedback: handleFeedback,
      onGameState: setGameState,
    });
    transportRef.current = transport;
    transport.start();

    let lastSentMs = 0;

    const sendCurrentPacket = (force = false) => {
      const now = performance.now();
      if (!force && now - lastSentMs < 7.5) return;
      lastSentMs = now;

      let flags = 0;
      if (touchDownRef.current) flags |= FLAG_TOUCH_DOWN;
      if (holdModeRef.current) flags |= FLAG_HOLD_MODE;
      if (pendingRecenterRef.current) {
        flags |= FLAG_RECENTER;
        pendingRecenterRef.current = false;
      }

      const q = lastOrientQuatRef.current;
      const m = motionRef.current;

      transport.sendSensor({
        flags,
        seq: ++seqRef.current,
        timestampMs: Math.floor(now) >>> 0,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
        rotAlpha: m.rotAlpha,
        rotBeta: m.rotBeta,
        rotGamma: m.rotGamma,
        linAccelMag: m.linAccelMag,
        halfFovXDeg: halfFovRef.current,
      });
      sentCountRef.current++;
    };

    flushNowRef.current = () => sendCurrentPacket(true);

    const onDeviceOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      lastOrientQuatRef.current = quatFromDeviceOrientation(
        e.alpha,
        e.beta,
        e.gamma,
        getScreenAngleDeg(),
      );
      sendCurrentPacket(false);
    };

    const onDeviceMotion = (e: DeviceMotionEvent) => {
      const rr = e.rotationRate;
      const acc = e.acceleration;
      motionRef.current = {
        rotAlpha: rr?.alpha ?? 0,
        rotBeta: rr?.beta ?? 0,
        rotGamma: rr?.gamma ?? 0,
        linAccelMag: acc ? Math.hypot(acc.x ?? 0, acc.y ?? 0, acc.z ?? 0) : 0,
      };
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
        if (phoneAudioRef.current) {
          void soundRef.current?.unlock();
        }
      }
    };

    window.addEventListener('deviceorientation', onDeviceOrientation);
    window.addEventListener('devicemotion', onDeviceMotion);
    document.addEventListener('visibilitychange', onVisibility);

    const hzTimer = window.setInterval(() => {
      setSendHz(sentCountRef.current);
      sentCountRef.current = 0;
    }, 1000);

    const flushTimer = window.setInterval(() => {
      if (pendingRecenterRef.current) sendCurrentPacket(true);
    }, 16);

    return () => {
      window.clearInterval(hzTimer);
      window.clearInterval(flushTimer);
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      window.removeEventListener('devicemotion', onDeviceMotion);
      document.removeEventListener('visibilitychange', onVisibility);
      flushNowRef.current = null;
      transport.dispose();
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, [activated, roomId]);

  const handleActivate = async () => {
    setPermError(null);
    const cleaned = roomId.trim().toUpperCase();
    if (!cleaned) {
      setPermError('Enter the room code.');
      return;
    }
    setRoomId(cleaned);

    if (!soundRef.current) {
      soundRef.current = new SoundEngine();
    }
    void soundRef.current.unlock().then((ok) => {
      if (ok && phoneAudioRef.current) soundRef.current?.playCalibrate();
    });

    try {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      const DME = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };

      const pOrient = typeof DOE?.requestPermission === 'function' ? DOE.requestPermission() : Promise.resolve('granted');
      const pMotion = typeof DME?.requestPermission === 'function' ? DME.requestPermission() : Promise.resolve('granted');

      const [orientRes, motionRes] = await Promise.all([pOrient, pMotion]);
      if (orientRes !== 'granted' && motionRes !== 'granted') {
        setPermError('Motion permission denied. Reload the page and tap "Allow".');
        return;
      }
    } catch {
      setPermError('Sensors are not available on this page.');
      return;
    }

    await acquireWakeLock();
    pendingRecenterRef.current = true;
    hapticsRef.current?.playGesture('arm');
    setActivated(true);
  };

  const triggerRecenter = () => {
    pendingRecenterRef.current = true;
    setRecenterTaught(true);
    setRippleKey((k) => k + 1);
    fireFx('calib', GEM_COLORS.ice);
    hapticsRef.current?.playGesture('recenter');
    flushNowRef.current?.();
    if (phoneAudioRef.current) soundRef.current?.playCalibrate();
  };

  const setThumb = (down: boolean) => {
    touchDownRef.current = down;
    setTouchDown(down);
    flushNowRef.current?.();
  };

  const sendCommand = (action: GameCommandAction) => {
    transportRef.current?.sendGameCommand(action);
    hapticsRef.current?.playGesture('uiTap');
    if (phoneAudioRef.current) soundRef.current?.playCalibrate();
  };

  /* ========== STATE 1: ONBOARDING ========== */
  if (!activated) {
    return (
      <div className="ctl ctl-start">
        <div className="ctl-start-inner">
          <div className="ctl-start-gem" aria-hidden="true">
            <Gem color={GEM_COLORS.amethyst} size={112} sides={8} />
          </div>

          <h1 className="ctl-start-title">Prism Cleave</h1>
          <p className="ctl-start-sub">Your phone is the blade. Point it at the PC screen.</p>

          {!hasUrlRoom && (
            <input
              className="ctl-code-input"
              type="text"
              maxLength={6}
              value={roomId}
              onChange={(e) => setRoomId(e.target.value.toUpperCase())}
              placeholder="CODE"
              autoCapitalize="characters"
              autoCorrect="off"
              aria-label="Room code"
            />
          )}

          {permError && <p className="ctl-error">{permError}</p>}

          <button className="ctl-start-btn" onClick={handleActivate}>
            Draw the blade
          </button>
          <p className="ctl-start-note">Motion access is needed to aim.</p>
        </div>
      </div>
    );
  }

  /* ========== STATE 2: THE CONTROLLER ========== */
  const isConnected = connStatus.status === 'joined';
  const statusText = isConnected
    ? connStatus.transport === 'webrtc'
      ? 'Linked · direct'
      : 'Linked · relay'
    : connStatus.status === 'host_disconnected'
      ? 'PC disconnected'
      : connStatus.status === 'error'
        ? 'Room not found'
        : 'Connecting…';

  const phaseBtn = phaseButton(gameState.phase);
  const armed = holdMode && touchDown;
  const tier = chainTier(chain);
  const tierColor = chainColor(chain);
  const best = Math.max(gameState.best, gameState.score);
  const showScore = gameState.phase !== 'menu' && gameState.phase !== 'lab';
  const shardCount = fx?.kind === 'combo' ? SHARDS_COMBO : SHARDS_SLICE;

  const padDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!holdMode) {
      triggerRecenter();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    hapticsRef.current?.playGesture('arm');
    setThumb(true);
  };
  const padUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (holdMode) {
      if (touchDownRef.current) hapticsRef.current?.playGesture('sheathe');
      setThumb(false);
    }
  };

  return (
    <div
      className={[
        'ctl',
        'ctl-play',
        `ctl-tier-${tier}`,
        armed ? 'is-armed' : '',
        gameState.phase === 'paused' ? 'is-paused' : '',
        isConnected ? '' : 'is-offline',
      ].join(' ')}
      style={{ ['--tier' as string]: tierColor }}
    >
      <div className="ctl-aura" aria-hidden="true" />
      {fx && (
        <div
          key={`flash-${fx.key}`}
          className={`ctl-flash ctl-flash-${fx.kind}`}
          style={{ ['--fx' as string]: fx.color }}
          aria-hidden="true"
        />
      )}

      {/* Top: status and the (deliberately out-of-the-way) settings stone */}
      <header className="ctl-top">
        <div className="ctl-status" role="status">
          <span className={`geo-status-gem ${isConnected ? 'is-lit' : ''}`} />
          <span>{statusText}</span>
        </div>
        <button className="ctl-settings" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
          <Icon name="settings" size={20} />
        </button>
      </header>

      {/* Middle: the crystal that reacts to every cut. Look, don't touch. */}
      <section className="ctl-display" aria-live="polite">
        <div
          key={fx ? `gem-${fx.key}` : 'gem'}
          className={`ctl-crystal ${fx ? `ctl-crystal-${fx.kind}` : ''}`}
        >
          <div className="ctl-crystal-halo" />
          <Gem color={gameState.phase === 'paused' ? GEM_COLORS.diamond : tierColor} size={132} sides={8} />
          {fx && (fx.kind === 'slice' || fx.kind === 'combo') && (
            <div className="ctl-shards" style={{ ['--fx' as string]: fx.color }} aria-hidden="true">
              {Array.from({ length: shardCount }, (_, i) => (
                <span
                  key={i}
                  style={{
                    ['--a' as string]: `${(360 / shardCount) * i + (fx.key % 37)}deg`,
                    ['--d' as string]: `${fx.kind === 'combo' ? 120 + (i % 3) * 22 : 70 + (i % 3) * 14}px`,
                  }}
                />
              ))}
            </div>
          )}
          {fx?.kind === 'bomb' && <div className="ctl-crack" aria-hidden="true" />}
        </div>

        <div className="ctl-readout">
          {chain >= 2 ? (
            <div key={`chain-${chain}`} className="ctl-chain">
              <span className="ctl-chain-x">×{chain}</span>
              <span className="ctl-chain-word">{fx?.kind === 'combo' ? 'Combo' : 'Chain'}</span>
            </div>
          ) : fx?.kind === 'combo' ? (
            <div key={`combo-${fx.key}`} className="ctl-chain">
              <span className="ctl-chain-word ctl-chain-solo">Combo</span>
            </div>
          ) : showScore ? (
            <div className="ctl-score">
              <strong>{gameState.score}</strong>
              <span>{gameState.phase === 'gameover' ? `Best ${best}` : `Best ${best}`}</span>
            </div>
          ) : (
            <div className="ctl-score ctl-score-idle">
              <span>{gameState.mode === 'zen' ? 'Zen' : 'Classic'}</span>
            </div>
          )}
          <p className="ctl-hint">
            {gameState.phase === 'gameover'
              ? `${gameState.mode === 'zen' ? "Time's up" : 'Game over'} · ${gameState.score} pts`
              : phaseHint(gameState.phase, holdMode, armed)}
          </p>
        </div>
      </section>

      {/* Thumb zone: two secondary stones far apart, then the big blade crystal */}
      <nav className="ctl-actions" aria-label="Controls">
        <button
          className={`ctl-stone ctl-stone-recenter ${recenterTaught ? '' : 'is-coach'}`}
          onPointerDown={(e) => {
            e.preventDefault();
            triggerRecenter();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') triggerRecenter();
          }}
        >
          {rippleKey > 0 && <span key={rippleKey} className="ctl-stone-ripple" aria-hidden="true" />}
          <Icon name="recenter" size={22} />
          <span>Recenter</span>
        </button>
        <button
          className={`ctl-stone ctl-stone-phase ${phaseBtn.icon === 'play' ? 'is-lit' : ''}`}
          disabled={!phaseBtn.action}
          onClick={() => phaseBtn.action && sendCommand(phaseBtn.action)}
        >
          <Icon name={phaseBtn.icon} size={22} />
          <span>{phaseBtn.label}</span>
        </button>
      </nav>

      <div className="ctl-pad-wrap">
        <div className="ctl-pad-glow" aria-hidden="true" />
        <div
          className={`ctl-pad ${armed ? 'is-pressed' : ''} ${holdMode ? '' : 'ctl-pad-auto'}`}
          role="button"
          aria-pressed={holdMode ? armed : undefined}
          aria-label={holdMode ? 'Hold to slice' : 'Tap to recenter'}
          onPointerDown={padDown}
          onPointerUp={padUp}
          onPointerCancel={() => {
            if (holdMode) {
              if (touchDownRef.current) hapticsRef.current?.playGesture('sheathe');
              setThumb(false);
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <svg className="ctl-pad-facets" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d="M8 0 L22 22 M92 0 L78 22 M8 100 L22 78 M92 100 L78 78 M0 14 L22 22 M100 14 L78 22 M0 86 L22 78 M100 86 L78 78" />
            <path d="M22 22 H78 V78 H22 Z" />
          </svg>
          <div className="ctl-pad-shine" aria-hidden="true" />
          <div className="ctl-pad-label">
            {holdMode ? (
              <>
                <span className="ctl-pad-title">{armed ? 'Blade live' : 'Hold to slice'}</span>
                <span className="ctl-pad-sub">{armed ? 'release to sheathe' : 'keep your thumb here'}</span>
              </>
            ) : (
              <>
                <span className="ctl-pad-title">Tap to recenter</span>
                <span className="ctl-pad-sub">automatic blade is on</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Settings: a stone sheet that slides up */}
      {settingsOpen && (
        <div className="sheet-backdrop ctl-sheet-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="sheet-panel ctl-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="sheet-header">
              <h2 className="geo-section-title">Settings</h2>
              <button className="sheet-done" onClick={() => setSettingsOpen(false)}>
                Done
              </button>
            </div>

            <div className="sheet-group">
              <span className="sheet-label">Slice mode</span>
              <div className="seg-control">
                <button className={holdMode ? 'active' : ''} onClick={() => setHoldMode(true)}>
                  Hold to slice
                </button>
                <button className={!holdMode ? 'active' : ''} onClick={() => setHoldMode(false)}>
                  Automatic
                </button>
              </div>
            </div>

            <div className="sheet-group">
              <span className="sheet-label">Sensitivity</span>
              <div className="seg-control seg-3">
                {(['low', 'medium', 'high'] as const).map((s) => (
                  <button key={s} className={sensitivity === s ? 'active' : ''} onClick={() => setSensitivity(s)}>
                    {s === 'low' ? 'Low' : s === 'medium' ? 'Medium' : 'High'}
                  </button>
                ))}
              </div>
            </div>

            <div className="sheet-row-switch">
              <span>Phone audio</span>
              <button
                role="switch"
                aria-checked={phoneAudio}
                className={`ios-switch ${phoneAudio ? 'on' : ''}`}
                onClick={() => {
                  const next = !phoneAudio;
                  setPhoneAudio(next);
                  if (next) {
                    if (!soundRef.current) {
                      soundRef.current = new SoundEngine();
                    }
                    void soundRef.current.unlock().then((ok) => {
                      if (ok) soundRef.current?.playCalibrate();
                    });
                  }
                }}
              >
                <span />
              </button>
            </div>

            <div className="sheet-row-switch">
              <span>Haptics</span>
              <button
                role="switch"
                aria-checked={hapticsEnabled}
                className={`ios-switch ${hapticsEnabled ? 'on' : ''}`}
                onClick={() => {
                  const next = !hapticsEnabled;
                  setHapticsEnabled(next);
                  setHapticTestMsg(null);
                  hapticsRef.current?.setEnabled(next);
                  if (next) hapticsRef.current?.playGesture('uiTap');
                }}
              >
                <span />
              </button>
            </div>

            {hapticsEnabled && (hapticCap === 'vibrate' || hapticCap === 'native-bridge') && (
              <>
                <div className="sheet-group">
                  <span className="sheet-label">Vibration</span>
                  <div className="seg-control seg-3">
                    {(['subtle', 'normal', 'strong'] as const).map((s) => (
                      <button
                        key={s}
                        className={hapticsStrength === s ? 'active' : ''}
                        onClick={() => {
                          setHapticsStrength(s);
                          hapticsRef.current?.setStrength(s);
                          const ok = hapticsRef.current?.testPulse() ?? false;
                          setHapticTestMsg(ok ? null : 'Vibration blocked by browser or OS settings.');
                        }}
                      >
                        {s === 'subtle' ? 'Subtle' : s === 'normal' ? 'Normal' : 'Strong'}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="ctl-sheet-test"
                  onClick={() => {
                    const ok = hapticsRef.current?.testPulse() ?? false;
                    setHapticTestMsg(
                      ok ? 'Pulse sent!' : 'Vibration blocked by browser, battery saver, or silent mode.',
                    );
                  }}
                >
                  Test vibration
                </button>
                {hapticTestMsg && <p className="sheet-note">{hapticTestMsg}</p>}
              </>
            )}

            {hapticsEnabled && hapticCap === 'ios-switch' && (
              <p className="sheet-note">
                iPhone browsers (Safari/Chrome on iOS) block web vibration during gameplay. Full dynamic vibration works on Android or in a native iOS app.
              </p>
            )}

            {hapticsEnabled && hapticCap === 'none' && (
              <p className="sheet-note">This browser does not expose vibration hardware.</p>
            )}

            {gameState.phase !== 'menu' && gameState.phase !== 'lab' && (
              <button
                className="ctl-sheet-menu"
                onClick={() => {
                  sendCommand('back_menu');
                  setSettingsOpen(false);
                }}
              >
                Back to menu
              </button>
            )}

            <div className="sheet-meta">
              {connStatus.transport === 'webrtc' ? 'P2P WebRTC' : 'WebSocket'} • {sendHz} Hz • WakeLock{' '}
              {wakeLockActive ? 'ON' : 'OFF'} •{' '}
              {hapticCap === 'vibrate'
                ? 'Haptics: Android'
                : hapticCap === 'native-bridge'
                  ? 'Haptics: Native'
                  : hapticCap === 'ios-switch'
                    ? 'Haptics: iOS Safari (limited)'
                    : 'Haptics: Unavailable'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
