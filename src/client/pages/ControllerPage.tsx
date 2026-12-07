import { useEffect, useRef, useState } from 'react';
import { quatFromDeviceOrientation } from '../../shared/math.js';
import {
  FEEDBACK_BOMB,
  FEEDBACK_CALIBRATED,
  FEEDBACK_COMBO,
  FEEDBACK_GAME_START,
  FEEDBACK_MISS,
  FEEDBACK_SLICE,
  FLAG_HOLD_MODE,
  FLAG_RECENTER,
  FLAG_TOUCH_DOWN,
  type FeedbackPacket,
  type GameCommandAction,
  type GameStatePayload,
} from '../../shared/protocol.js';
import { SoundEngine } from '../audio/soundEngine.js';
import {
  ControllerTransport,
  type ControllerTransportStatus,
} from '../net/controllerTransport.js';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

interface GlowPulse {
  tone: 'cyan' | 'gold' | 'red' | 'green';
  key: number;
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

  const [holdMode, setHoldMode] = useState(false);
  const [touchDown, setTouchDown] = useState(false);
  const [sensitivity, setSensitivity] = useState<SensitivityPreset>('medium');
  const [phoneAudio, setPhoneAudio] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [sendHz, setSendHz] = useState(0);
  const [rippleKey, setRippleKey] = useState(0);
  const [pulse, setPulse] = useState<GlowPulse | null>(null);

  const transportRef = useRef<ControllerTransport | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const holdModeRef = useRef(false);
  const touchDownRef = useRef(false);
  const halfFovRef = useRef(SENSITIVITY_FOV.medium);
  const phoneAudioRef = useRef(false);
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
  }, [phoneAudio]);

  useEffect(() => {
    const preventGesture = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', preventGesture, { passive: false });
    document.addEventListener('gesturechange', preventGesture, { passive: false });
    return () => {
      document.removeEventListener('gesturestart', preventGesture);
      document.removeEventListener('gesturechange', preventGesture);
    };
  }, []);

  const triggerGlow = (tone: GlowPulse['tone']) => {
    setPulse({ tone, key: Date.now() + Math.random() });
  };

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
      switch (fb.kind) {
        case FEEDBACK_SLICE:
          triggerGlow('cyan');
          if (phoneAudioRef.current) soundRef.current?.playSlice(0, 1);
          break;
        case FEEDBACK_COMBO:
          triggerGlow('gold');
          if (phoneAudioRef.current) soundRef.current?.playCombo(3);
          break;
        case FEEDBACK_BOMB:
          triggerGlow('red');
          if (phoneAudioRef.current) soundRef.current?.playBombExplode();
          break;
        case FEEDBACK_MISS:
          triggerGlow('red');
          break;
        case FEEDBACK_CALIBRATED:
          triggerGlow('cyan');
          break;
        case FEEDBACK_GAME_START:
          triggerGlow('green');
          break;
        default:
          break;
      }
    };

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
      if (!force && now - lastSentMs < 13) return;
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
      setPermError('Inserisci il codice stanza.');
      return;
    }
    setRoomId(cleaned);

    if (!soundRef.current) {
      soundRef.current = new SoundEngine();
    }
    soundRef.current.unlock();

    try {
      const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      const DME = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };

      const pOrient = typeof DOE?.requestPermission === 'function' ? DOE.requestPermission() : Promise.resolve('granted');
      const pMotion = typeof DME?.requestPermission === 'function' ? DME.requestPermission() : Promise.resolve('granted');

      const [orientRes, motionRes] = await Promise.all([pOrient, pMotion]);
      if (orientRes !== 'granted' && motionRes !== 'granted') {
        setPermError('Permesso movimento negato. Ricarica la pagina e tocca "Consenti".');
        return;
      }
    } catch {
      setPermError('Sensori non disponibili su questa pagina.');
      return;
    }

    await acquireWakeLock();
    pendingRecenterRef.current = true;
    setActivated(true);
  };

  const triggerRecenter = () => {
    pendingRecenterRef.current = true;
    setRippleKey((k) => k + 1);
    triggerGlow('cyan');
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
    triggerGlow('cyan');
    if (phoneAudioRef.current) soundRef.current?.playCalibrate();
  };

  /* ========== STATE 1: MINIMAL ONBOARDING ========== */
  if (!activated) {
    return (
      <div className="phone-shell phone-start">
        <div className="phone-start-inner">
          <div className="phone-hero-icon" aria-hidden="true">
            <svg width="72" height="72" viewBox="0 0 72 72" fill="none">
              <path
                d="M14 48C22 30 38 18 58 14"
                stroke="url(#bladeGrad)"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              <rect
                x="26"
                y="22"
                width="20"
                height="34"
                rx="5"
                stroke="#f8fafc"
                strokeWidth="2.2"
                fill="rgba(255,255,255,0.04)"
              />
              <line x1="33" y1="51" x2="39" y2="51" stroke="rgba(255,255,255,0.5)" strokeWidth="2" strokeLinecap="round" />
              <circle cx="58" cy="14" r="3.5" fill="#38bdf8" />
              <defs>
                <linearGradient id="bladeGrad" x1="14" y1="48" x2="58" y2="14" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#38bdf8" stopOpacity="0" />
                  <stop offset="1" stopColor="#38bdf8" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          <h1 className="phone-title">Prism Cleave</h1>
          <p className="phone-subtitle">Punta l’iPhone verso lo schermo del PC</p>

          {!hasUrlRoom && (
            <input
              className="phone-code-input"
              type="text"
              maxLength={6}
              value={roomId}
              onChange={(e) => setRoomId(e.target.value.toUpperCase())}
              placeholder="CODICE"
              autoCapitalize="characters"
              autoCorrect="off"
            />
          )}

          {permError && <p className="phone-error">{permError}</p>}

          <button className="phone-start-btn" onClick={handleActivate}>
            Inizia
          </button>
        </div>
      </div>
    );
  }

  /* ========== STATE 2: REFINED ACTIVE CONTROLLER ========== */
  const isConnected = connStatus.status === 'joined';
  const statusDotClass = !isConnected
    ? 'status-dot-off'
    : connStatus.transport === 'webrtc'
      ? 'status-dot-p2p'
      : 'status-dot-ws';

  const statusText = isConnected
    ? 'Connesso'
    : connStatus.status === 'host_disconnected'
      ? 'PC disconnesso'
      : connStatus.status === 'error'
        ? 'Stanza non trovata'
        : 'Connessione...';

  const canPause = gameState.phase === 'playing' || gameState.phase === 'paused';
  const isPaused = gameState.phase === 'paused';

  return (
    <div className={`phone-shell phone-play ${touchDown ? 'phone-play-armed' : ''}`}>
      {pulse && <div key={pulse.key} className={`phone-glow phone-glow-${pulse.tone}`} />}

      {/* Unified Header: Status dot + Pause + Settings gear */}
      <header className="phone-header">
        <div className="phone-status">
          <span className={`status-dot ${statusDotClass}`} />
          <span>{statusText}</span>
        </div>

        <div className="phone-header-actions">
          <button
            className={`phone-gear-btn ${isPaused ? 'is-active' : ''}`}
            aria-label={isPaused ? 'Riprendi' : 'Pausa'}
            disabled={!canPause}
            onClick={() => sendCommand('toggle_pause')}
          >
            {isPaused ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <path d="M7 5v14l11-7-11-7z" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            )}
          </button>

          <button
            className="phone-gear-btn"
            aria-label="Impostazioni"
            onClick={() => setSettingsOpen(true)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>

      {/* Compact Non-Blocking Phase Banner (Game Over / Pause) */}
      {(gameState.phase === 'gameover' || gameState.phase === 'paused') && (
        <div className="phone-phase-banner">
          {gameState.phase === 'gameover' ? (
            <>
              <span className="phone-banner-eyebrow">
                {gameState.mode === 'zen' ? 'Tempo scaduto' : 'Partita terminata'}
              </span>
              <strong className="phone-banner-score">{gameState.score} PT</strong>
              <span className="phone-banner-meta">Record: {Math.max(gameState.best, gameState.score)}</span>
            </>
          ) : (
            <>
              <span className="phone-banner-eyebrow">In pausa</span>
              <span className="phone-banner-meta">Taglia un cristallo sullo schermo o premi ▶</span>
            </>
          )}
        </div>
      )}

      {/* Always-live Gyro Control Surface */}
      {holdMode ? (
        <main className="phone-stage">
          <div
            className={`phone-orb phone-orb-hold ${touchDown ? 'is-pressed' : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setThumb(true);
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              setThumb(false);
            }}
            onPointerCancel={() => setThumb(false)}
          >
            <div className="orb-ring" />
            <span className="orb-label">{touchDown ? 'Lama attiva' : 'Tieni premuto'}</span>
          </div>

          <button
            className="phone-recenter-pill"
            onPointerDown={(e) => {
              e.preventDefault();
              triggerRecenter();
            }}
          >
            Ricentra mirino
          </button>

          <p className="phone-hint">
            {gameState.phase === 'playing'
              ? 'Tieni premuto e muovi il polso per tagliare'
              : 'Taglia un cristallo sullo schermo'}
          </p>
        </main>
      ) : (
        <main
          className="phone-stage phone-stage-tap"
          onPointerDown={(e) => {
            e.preventDefault();
            triggerRecenter();
          }}
        >
          <div className="phone-orb phone-orb-center">
            {rippleKey > 0 && <span key={rippleKey} className="orb-ripple" />}
            <div className="orb-crosshair" aria-hidden="true">
              <span />
              <span />
            </div>
            <span className="orb-label">Ricentra</span>
          </div>

          <p className="phone-hint">
            {gameState.phase === 'playing'
              ? 'Tocca per centrare • Muovi il polso per tagliare'
              : 'Taglia un cristallo sullo schermo'}
          </p>
        </main>
      )}

      {/* Slide-up Minimal Settings Sheet */}
      {settingsOpen && (
        <div className="sheet-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="sheet-header">
              <h2>Impostazioni</h2>
              <button className="sheet-done" onClick={() => setSettingsOpen(false)}>
                Fine
              </button>
            </div>

            <div className="sheet-group">
              <span className="sheet-label">Modalità taglio</span>
              <div className="seg-control">
                <button className={!holdMode ? 'active' : ''} onClick={() => setHoldMode(false)}>
                  Automatico
                </button>
                <button className={holdMode ? 'active' : ''} onClick={() => setHoldMode(true)}>
                  Tieni premuto
                </button>
              </div>
            </div>

            <div className="sheet-group">
              <span className="sheet-label">Sensibilità</span>
              <div className="seg-control seg-3">
                <button
                  className={sensitivity === 'low' ? 'active' : ''}
                  onClick={() => setSensitivity('low')}
                >
                  Bassa
                </button>
                <button
                  className={sensitivity === 'medium' ? 'active' : ''}
                  onClick={() => setSensitivity('medium')}
                >
                  Media
                </button>
                <button
                  className={sensitivity === 'high' ? 'active' : ''}
                  onClick={() => setSensitivity('high')}
                >
                  Alta
                </button>
              </div>
            </div>

            <div className="sheet-row-switch">
              <span>Suono sul telefono</span>
              <button
                role="switch"
                aria-checked={phoneAudio}
                className={`ios-switch ${phoneAudio ? 'on' : ''}`}
                onClick={() => {
                  soundRef.current?.unlock();
                  setPhoneAudio((v) => !v);
                }}
              >
                <span />
              </button>
            </div>

            <div className="sheet-meta">
              {connStatus.transport === 'webrtc' ? 'P2P WebRTC' : 'WebSocket'} • {sendHz} Hz • WakeLock{' '}
              {wakeLockActive ? 'ON' : 'OFF'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
