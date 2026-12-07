import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  LEADERBOARD_MAX_NAME_LEN,
  sanitizePlayerName,
  type LeaderboardEntry,
} from '../../shared/leaderboard.js';
import { FEEDBACK_CALIBRATED } from '../../shared/protocol.js';
import { SoundEngine } from '../audio/soundEngine.js';
import { FruitNinjaEngine } from '../games/fruitNinja/engine.js';
import { FruitNinjaRenderer } from '../games/fruitNinja/renderer.js';
import { Fruit3DRenderer } from '../games/fruitNinja/renderer3d.js';
import type { GameHudSnapshot } from '../games/fruitNinja/types.js';
import {
  ControllerPipeline,
  DEFAULT_TUNING,
  type TuningConfig,
} from '../input/controllerPipeline.js';
import { HostTransport, type TelemetrySnapshot } from '../net/hostTransport.js';
import { fetchClassicLeaderboard, submitClassicRecord } from '../net/leaderboardApi.js';

interface LiveSensorReadout {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  speed: number;
  angularSpeedDeg: number;
  linearAccelMag: number;
  isSlashing: boolean;
  holdMode: boolean;
}

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  wsConnected: false,
  controllerConnected: false,
  roomId: null,
  transport: 'none',
  rtcState: 'idle',
  preferWebRTC: true,
  rttMs: 0,
  hz: 0,
  droppedPackets: 0,
  totalPackets: 0,
};

const STORAGE_PLAYER_NAME = 'prism_cleave_player_name';
const LEGACY_PLAYER_NAME = 'gyro_dojo_player_name';

export function HostPage() {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const pipelineRef = useRef<ControllerPipeline | null>(null);
  const engineRef = useRef<FruitNinjaEngine | null>(null);
  const transportRef = useRef<HostTransport | null>(null);
  const showSettingsRef = useRef(false);
  const showLeaderboardRef = useRef(false);
  const showLandingRef = useRef(true);
  const mouseDownRef = useRef(false);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [publicOrigin, setPublicOrigin] = useState<string>(() => window.location.origin);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [showQrModal, setShowQrModal] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showLeaderboard, setShowLeaderboard] = useState<boolean>(false);
  const [leaderboardEntries, setLeaderboardEntries] = useState<LeaderboardEntry[]>([]);
  const [leaderboardTotal, setLeaderboardTotal] = useState<number>(0);
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_PLAYER_NAME) ?? localStorage.getItem(LEGACY_PLAYER_NAME) ?? '';
    } catch {
      return '';
    }
  });
  const [savingRecord, setSavingRecord] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<{ entryId: string; rank: number } | null>(null);
  const [muted, setMuted] = useState<boolean>(false);
  const [tuning, setTuning] = useState<TuningConfig>({ ...DEFAULT_TUNING });
  const [hud, setHud] = useState<GameHudSnapshot | null>(null);
  const [modelsLoaded, setModelsLoaded] = useState<{ loaded: number; total: number }>({ loaded: 0, total: 5 });
  const [readout, setReadout] = useState<LiveSensorReadout>({
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    speed: 0,
    angularSpeedDeg: 0,
    linearAccelMag: 0,
    isSlashing: false,
    holdMode: false,
  });

  const showLanding = (!telemetry.controllerConnected && !tuning.mouseMode) || showQrModal;

  useEffect(() => {
    showSettingsRef.current = showSettings;
  }, [showSettings]);

  useEffect(() => {
    showLeaderboardRef.current = showLeaderboard;
  }, [showLeaderboard]);

  useEffect(() => {
    showLandingRef.current = showLanding;
  }, [showLanding]);

  const refreshLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const data = await fetchClassicLeaderboard(50);
      setLeaderboardEntries(data.entries);
      setLeaderboardTotal(data.totalCount);
    } catch {
      setLeaderboardError('Classifica non raggiungibile al momento');
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const closeLeaderboard = useCallback(() => {
    setShowLeaderboard(false);
    engineRef.current?.refreshActiveOrbs();
  }, []);

  const openOrToggleSettings = useCallback(() => {
    soundRef.current?.unlock();
    setShowSettings((prev) => {
      const next = !prev;
      if (next && engineRef.current?.getHudSnapshot().phase === 'playing') {
        engineRef.current.pauseGame();
      }
      return next;
    });
  }, []);

  useEffect(() => {
    void refreshLeaderboard();
  }, [refreshLeaderboard]);

  useEffect(() => {
    if (showLeaderboard) {
      void refreshLeaderboard();
    }
  }, [showLeaderboard, refreshLeaderboard]);

  useEffect(() => {
    if (hud?.phase !== 'gameover') {
      setSavedRecord(null);
      setSaveError(null);
      setSavingRecord(false);
    } else if (hud.mode === 'classic') {
      void refreshLeaderboard();
    }
  }, [hud?.phase, hud?.mode, refreshLeaderboard]);

  useEffect(() => {
    fetch('/api/info')
      .then((r) => r.json())
      .then((info: { publicUrl?: string | null }) => {
        if (info.publicUrl && info.publicUrl.startsWith('https://')) {
          setPublicOrigin(info.publicUrl);
        } else {
          setPublicOrigin(window.location.origin);
        }
      })
      .catch(() => {
        setPublicOrigin(window.location.origin);
      });
  }, []);

  const controllerUrl = telemetry.roomId
    ? `${publicOrigin}/controller?room=${encodeURIComponent(telemetry.roomId)}`
    : '';

  useEffect(() => {
    if (!controllerUrl) return;
    QRCode.toDataURL(controllerUrl, {
      width: 260,
      margin: 2,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [controllerUrl]);

  useEffect(() => {
    const sound = new SoundEngine();
    const pipeline = new ControllerPipeline();
    const renderer = new FruitNinjaRenderer();
    const webglCanvas = webglCanvasRef.current;
    const renderer3d = webglCanvas
      ? new Fruit3DRenderer(webglCanvas, (loaded, total) => setModelsLoaded({ loaded, total }))
      : null;
    let transport: HostTransport;

    const syncGameStateToPhone = (snapshot: GameHudSnapshot) => {
      const best = snapshot.mode === 'classic' ? snapshot.bestClassic : snapshot.bestZen;
      transport?.sendGameState({
        phase: snapshot.phase,
        mode: snapshot.mode,
        score: snapshot.score,
        best,
      });
    };

    const engine = new FruitNinjaEngine(sound, {
      onFeedback: (kind, intensity) => transport.sendFeedback(kind, intensity ?? 1),
      onHudChange: (snapshot) => {
        setHud(snapshot);
        syncGameStateToPhone(snapshot);
      },
      onOpenLeaderboard: () => {
        setShowLeaderboard(true);
      },
    });

    transport = new HostTransport({
      onTelemetry: (t) => {
        setTelemetry(t);
        pipeline.setConnected(t.controllerConnected);
        if (t.controllerConnected) {
          setShowQrModal(false);
        }
      },
      onSensorPacket: (pkt, receivedAtMs) => {
        const didRecenter = pipeline.ingestSensorPacket(pkt, receivedAtMs);
        if (didRecenter) {
          engine.triggerRecenterFlash();
          transport.sendFeedback(FEEDBACK_CALIBRATED, 1);
        }
        const currentHalfFov = pipeline.getTuning().halfFovXDeg;
        setTuning((prev) =>
          Math.abs(prev.halfFovXDeg - currentHalfFov) > 0.25
            ? { ...prev, halfFovXDeg: currentHalfFov }
            : prev,
        );
      },
      onGameCommand: (action) => {
        sound.unlock();
        engine.executeCommand(action);
      },
    });

    soundRef.current = sound;
    pipelineRef.current = pipeline;
    engineRef.current = engine;
    transportRef.current = transport;
    if (import.meta.env.DEV) {
      (window as unknown as { __prism?: unknown }).__prism = { engine, pipeline };
    }
    const initHud = engine.getHudSnapshot();
    setHud(initHud);
    syncGameStateToPhone(initHud);

    transport.start();

    const bgCanvas = bgCanvasRef.current;
    const canvas = canvasRef.current;
    const handleResize = () => {
      if (!canvas || !bgCanvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      for (const c of [bgCanvas, canvas]) {
        c.width = Math.floor(w * dpr);
        c.height = Math.floor(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
        const c2d = c.getContext('2d');
        if (c2d) c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      renderer3d?.resize(w, h);
      pipeline.setAspect(w / h);
      engine.resize(w, h);
    };

    handleResize();
    window.addEventListener('resize', handleResize);

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.isContentEditable);

      if (isTyping) {
        if (e.key === 'Escape') {
          target?.blur();
        }
        return;
      }

      if (e.key === 's' || e.key === 'S' || e.key === 'd' || e.key === 'D') {
        openOrToggleSettings();
      } else if (e.key === 'l' || e.key === 'L') {
        if (engine.getHudSnapshot().phase === 'menu') {
          sound.unlock();
          setShowLeaderboard((prev) => !prev);
        }
      } else if (e.key === 'p' || e.key === 'P') {
        sound.unlock();
        engine.togglePause();
      } else if (e.key === 'm' || e.key === 'M') {
        setTuning((prev) => {
          const next = { ...prev, mouseMode: !prev.mouseMode };
          pipeline.setTuning(next);
          return next;
        });
      } else if (e.key === 'c' || e.key === 'C' || e.key === ' ') {
        if (pipeline.state.connected) {
          pipeline.recenter();
          engine.triggerRecenterFlash();
          transport.sendFeedback(FEEDBACK_CALIBRATED, 1);
        }
      } else if (e.key === 'Escape') {
        if (showLeaderboardRef.current) {
          closeLeaderboard();
        } else if (showSettingsRef.current) {
          setShowSettings(false);
        } else {
          const phase = engine.getHudSnapshot().phase;
          if (phase === 'playing' || phase === 'paused') {
            engine.togglePause();
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const readoutTimer = window.setInterval(() => {
      if (!showSettingsRef.current) return;
      const s = pipeline.state;
      setReadout({
        yawDeg: s.yawDeg,
        pitchDeg: s.pitchDeg,
        rollDeg: s.rollDeg,
        speed: s.speed,
        angularSpeedDeg: s.angularSpeedDeg,
        linearAccelMag: s.linearAccelMag,
        isSlashing: s.isSlashing,
        holdMode: s.holdMode,
      });
    }, 100);

    let rafId = 0;
    let lastMs = performance.now();
    const frame = (nowMs: number) => {
      const dtSec = (nowMs - lastMs) * 0.001;
      lastMs = nowMs;
      pipeline.tick(nowMs);
      const bgCtx = bgCanvas?.getContext('2d');
      const fgCtx = canvas?.getContext('2d');
      if (bgCtx && fgCtx) {
        const inputSuspended =
          showLandingRef.current || showLeaderboardRef.current || showSettingsRef.current;
        const scene = engine.update(dtSec, nowMs, pipeline.state, showSettingsRef.current, inputSuspended);
        renderer.renderBackground(bgCtx, scene);
        renderer3d?.render(scene);
        renderer.renderOverlay(fgCtx, scene);
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(readoutTimer);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
      renderer3d?.dispose();
      transport.dispose();
    };
  }, [closeLeaderboard, openOrToggleSettings]);

  const updateTuning = (partial: Partial<TuningConfig>) => {
    setTuning((prev) => {
      const next = { ...prev, ...partial };
      pipelineRef.current?.setTuning(next);
      return next;
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    soundRef.current?.unlock();
    mouseDownRef.current = true;
    engineRef.current?.resetBladeStroke();
    if (pipelineRef.current?.getTuning().mouseMode) {
      pipelineRef.current.ingestMouse(
        e.clientX / window.innerWidth,
        e.clientY / window.innerHeight,
        true,
        performance.now(),
        true,
      );
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pipelineRef.current?.getTuning().mouseMode) {
      pipelineRef.current.ingestMouse(
        e.clientX / window.innerWidth,
        e.clientY / window.innerHeight,
        mouseDownRef.current,
        performance.now(),
        false,
      );
    }
  };

  const handleCanvasPointerUp = () => {
    mouseDownRef.current = false;
    engineRef.current?.resetBladeStroke();
    if (pipelineRef.current?.getTuning().mouseMode) {
      const s = pipelineRef.current.state;
      pipelineRef.current.ingestMouse(s.x, s.y, false, performance.now(), true);
    }
  };

  const toggleMute = () => {
    soundRef.current?.unlock();
    const next = !muted;
    setMuted(next);
    soundRef.current?.setMuted(next);
  };

  const handleRecenter = () => {
    soundRef.current?.unlock();
    pipelineRef.current?.recenter();
    engineRef.current?.triggerRecenterFlash();
    transportRef.current?.sendFeedback(FEEDBACK_CALIBRATED, 1);
  };

  const transportLabel =
    telemetry.transport === 'webrtc'
      ? 'P2P WebRTC'
      : telemetry.transport === 'ws'
        ? 'WS'
        : tuning.mouseMode
          ? 'Mouse'
          : 'In attesa';

  const transportBadgeClass =
    telemetry.transport === 'webrtc'
      ? 'pill pill-green'
      : telemetry.transport === 'ws'
        ? 'pill pill-amber'
        : tuning.mouseMode
          ? 'pill pill-blue'
          : 'pill pill-muted';

  const canPause = hud?.phase === 'playing' || hud?.phase === 'paused';
  const isPaused = hud?.phase === 'paused';

  const projectedClassicRank = useMemo(() => {
    if (!hud || hud.mode !== 'classic' || hud.score <= 0) return null;
    let rank = 1;
    for (const entry of leaderboardEntries) {
      if (
        entry.score > hud.score ||
        (entry.score === hud.score && entry.maxCombo > hud.maxCombo) ||
        (entry.score === hud.score && entry.maxCombo === hud.maxCombo && entry.fruitsSliced >= hud.fruitsSliced)
      ) {
        rank++;
      } else {
        break;
      }
    }
    return rank;
  }, [hud, leaderboardEntries]);

  const handleSaveClassicRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hud || hud.mode !== 'classic' || hud.score <= 0 || savingRecord || savedRecord) return;
    const cleanName = sanitizePlayerName(playerName);
    if (!cleanName) {
      setSaveError('Inserisci il tuo nome per salvare il record');
      return;
    }
    setSavingRecord(true);
    setSaveError(null);
    try {
      try {
        localStorage.setItem(STORAGE_PLAYER_NAME, cleanName);
      } catch {
        // ignore storage errors
      }
      const res = await submitClassicRecord({
        name: cleanName,
        score: hud.score,
        fruitsSliced: hud.fruitsSliced,
        maxCombo: hud.maxCombo,
      });
      setLeaderboardEntries(res.entries);
      setLeaderboardTotal(res.totalCount);
      setSavedRecord({ entryId: res.entry.id, rank: res.rank });
      soundRef.current?.playCalibrate();
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Errore durante il salvataggio');
    } finally {
      setSavingRecord(false);
    }
  };

  return (
    <div className="host-root">
      {/* Layer 1: Obsidian Prism Vault Background & Mode Pedestals */}
      <canvas ref={bgCanvasRef} className="game-canvas game-canvas-bg" />
      {/* Layer 2: Real-Time Three.js WebGL 3D Crystal Fruits & Shards */}
      <canvas ref={webglCanvasRef} className="game-canvas game-canvas-3d" />
      {/* Layer 3: Crystal VFX, Blade Trail, HUD & Mouse Input */}
      <canvas
        ref={canvasRef}
        className="game-canvas game-canvas-overlay"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerLeave={handleCanvasPointerUp}
      />

      {/* Unified Top Bar: connection telemetry on left + ONLY Pause & Settings on right */}
      {!showLanding && (
        <header className="top-bar">
          <div className="top-bar-group">
            <span className={transportBadgeClass}>
              <span className="dot" />
              {transportLabel}
            </span>
            {telemetry.controllerConnected && (
              <>
                <span className="pill pill-stat">{telemetry.rttMs} ms</span>
                <span className="pill pill-stat">{telemetry.hz} Hz</span>
              </>
            )}
            {modelsLoaded.loaded < modelsLoaded.total && (
              <span className="pill pill-muted">
                3D {modelsLoaded.loaded}/{modelsLoaded.total}
              </span>
            )}
          </div>

          <div />

          <div className="top-bar-group">
            <button
              className={`btn-chip ${isPaused ? 'btn-chip-active' : ''}`}
              disabled={!canPause}
              onClick={() => {
                soundRef.current?.unlock();
                engineRef.current?.togglePause();
              }}
              title={canPause ? 'Pausa / Riprendi (tasto P)' : 'Disponibile durante la partita'}
            >
              {isPaused ? (
                <svg className="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4.5 3.2 12.8 8l-8.3 4.8V3.2Z" fill="currentColor" />
                </svg>
              ) : (
                <svg className="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="4" y="3" width="2.8" height="10" rx="0.8" fill="currentColor" />
                  <rect x="9.2" y="3" width="2.8" height="10" rx="0.8" fill="currentColor" />
                </svg>
              )}
              {isPaused ? 'Riprendi' : 'Pausa'}
              <kbd className="kbd-micro">P</kbd>
            </button>

            <button
              className={`btn-chip ${showSettings ? 'btn-chip-active' : ''}`}
              onClick={openOrToggleSettings}
              title="Impostazioni (tasto S)"
            >
              <svg className="ui-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.4" />
                <path
                  d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
              Impostazioni
              <kbd className="kbd-micro">S</kbd>
            </button>
          </div>
        </header>
      )}

      {/* Minimal Menu Footer Cue + Dedicated Bottom-Right Hall of Fame Plaque */}
      {!showLanding && hud?.phase === 'menu' && (
        <>
          <footer className="menu-footer-bar" aria-hidden="true">
            <div className="menu-footer-primary">
              <span className="slash-cue-glyph" />
              <span>Taglia un cristallo per iniziare</span>
            </div>
          </footer>

          <button
            type="button"
            className="menu-leaderboard-plaque"
            onClick={() => {
              soundRef.current?.unlock();
              setShowLeaderboard(true);
            }}
            title="Apri Classifica Globale (tasto L)"
          >
            <span className="plaque-top-shimmer" aria-hidden="true" />
            <span className="plaque-emblem" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4.5 2.5h7v3.4a3.5 3.5 0 0 1-7 0V2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinejoin="round"
                />
                <path
                  d="M4.5 3.8H2.4v1.4a2.2 2.2 0 0 0 2.1 2.2M11.5 3.8h2.1v1.4a2.2 2.2 0 0 1-2.1 2.2M8 9.4v3.1M5.4 13.2h5.2"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="plaque-copy">
              <span className="plaque-eyebrow">CLASSIFICA GLOBALE</span>
              <span className="plaque-champion">
                {leaderboardEntries[0]
                  ? `✦ #1 ${leaderboardEntries[0].name} · ${leaderboardEntries[0].score} PT`
                  : 'Podio Modalità Classica'}
              </span>
            </span>
            <kbd className="kbd-micro plaque-kbd">L</kbd>
          </button>
        </>
      )}

      {/* Minimal Landing Screen */}
      {showLanding && (
        <div
          className="landing-screen"
          onClick={() => {
            soundRef.current?.unlock();
            if (telemetry.controllerConnected) setShowQrModal(false);
          }}
        >
          <div className="landing-content" onClick={(e) => e.stopPropagation()}>
            <span className="landing-eyebrow">CRYSTAL MOTION ARCADE · 3D</span>
            <h1 className="landing-title">PRISM CLEAVE</h1>
            <p className="landing-subtitle">Inquadra il QR code con l’iPhone per iniziare</p>

            <div className="landing-qr">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="QR Code" width={236} height={236} />
              ) : (
                <div className="landing-qr-skeleton" />
              )}
            </div>

            <button
              className="landing-mouse-btn"
              onClick={() => {
                soundRef.current?.unlock();
                setShowQrModal(false);
                updateTuning({ mouseMode: true });
              }}
            >
              Gioca con il Mouse <kbd className="kbd-micro">M</kbd>
            </button>
          </div>
        </div>
      )}

      {/* Classic Game Over: Right-Hand Docked Leaderboard with inline Record Save */}
      {!showLanding && hud?.phase === 'gameover' && hud.mode === 'classic' && (
        <aside className="gameover-leaderboard-dock" aria-label="Classifica Globale Modalità Classica">
          <div className="leaderboard-top-accent" />
          <div className="leaderboard-header dock-header">
            <div>
              <div className="leaderboard-eyebrow">MODALITÀ CLASSICA</div>
              <h2 className="leaderboard-title dock-title">CLASSIFICA</h2>
            </div>
            <button
              type="button"
              className="leaderboard-refresh-btn"
              onClick={() => void refreshLeaderboard()}
              disabled={leaderboardLoading}
            >
              {leaderboardLoading ? '...' : 'Aggiorna'}
            </button>
          </div>

          {hud.score > 0 && (
            <div className="dock-save-box">
              {savedRecord ? (
                <div className="record-saved-row">
                  <span className="record-saved-badge">
                    <span className="record-diamond" />
                    Salvato · #{savedRecord.rank} in Classifica
                  </span>
                </div>
              ) : (
                <>
                  <div className="dock-save-meta">
                    <span className="dock-save-label">Salva il tuo punteggio</span>
                    <div className="dock-save-pills">
                      {projectedClassicRank !== null && (
                        <span
                          className={`record-rank-pill dock-rank-pill ${projectedClassicRank <= 3 ? 'record-rank-pill-top' : ''}`}
                          title="Posizione stimata in classifica globale"
                        >
                          {projectedClassicRank === 1 ? '✦ #1' : `#${projectedClassicRank}`}
                        </span>
                      )}
                      <span className="dock-score-pill">{hud.score} PT</span>
                    </div>
                  </div>
                  <form className="dock-save-form" onSubmit={handleSaveClassicRecord}>
                    <input
                      type="text"
                      className="record-name-input dock-name-input"
                      value={playerName}
                      onChange={(e) => {
                        setPlayerName(e.target.value);
                        if (saveError) setSaveError(null);
                      }}
                      placeholder="Il tuo nome..."
                      maxLength={LEADERBOARD_MAX_NAME_LEN}
                      autoComplete="nickname"
                      aria-label="Nome giocatore per salvare il record"
                    />
                    <button
                      type="submit"
                      className="record-save-btn"
                      disabled={savingRecord || !sanitizePlayerName(playerName)}
                    >
                      {savingRecord ? '...' : 'Salva'}
                    </button>
                  </form>
                </>
              )}
              {saveError && <div className="record-save-error">{saveError}</div>}
            </div>
          )}

          <div className="leaderboard-body dock-body">
            {leaderboardLoading && leaderboardEntries.length === 0 ? (
              <div className="leaderboard-empty">Caricamento classifica...</div>
            ) : leaderboardError && leaderboardEntries.length === 0 ? (
              <div className="leaderboard-empty">{leaderboardError}</div>
            ) : leaderboardEntries.length === 0 ? (
              <div className="leaderboard-empty">
                <div className="leaderboard-empty-diamond" />
                <strong>Nessun record salvato</strong>
                <span>Inserisci il tuo nome qui sopra per inaugurare il podio.</span>
              </div>
            ) : (
              <ol className="leaderboard-list">
                {leaderboardEntries.map((entry, idx) => {
                  const rank = idx + 1;
                  const isRecent = savedRecord?.entryId === entry.id;
                  const rankClass =
                    rank === 1
                      ? 'rank-badge-gold'
                      : rank === 2
                        ? 'rank-badge-silver'
                        : rank === 3
                          ? 'rank-badge-bronze'
                          : 'rank-badge-std';
                  return (
                    <li
                      key={entry.id}
                      className={`leaderboard-row ${rank <= 3 ? `leaderboard-row-top${rank}` : ''} ${isRecent ? 'leaderboard-row-highlight' : ''}`}
                    >
                      <span className={`rank-badge ${rankClass}`}>
                        <span>{rank}</span>
                      </span>
                      <div className="leaderboard-player">
                        <div className="leaderboard-name-line">
                          <span className="leaderboard-name">{entry.name}</span>
                          {isRecent && <span className="leaderboard-you-tag">TU</span>}
                        </div>
                        <span className="leaderboard-meta">
                          {entry.fruitsSliced} frutti
                          {entry.maxCombo >= 3 ? ` · Combo ${entry.maxCombo}x` : ''}
                        </span>
                      </div>
                      <div className="leaderboard-score">
                        <strong>{entry.score}</strong>
                        <span>PT</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          <div className="leaderboard-footer">
            <span>
              {leaderboardTotal > 0
                ? `${leaderboardTotal} ${leaderboardTotal === 1 ? 'record' : 'record'}`
                : 'Pronto per il primo record'}
            </span>
          </div>
        </aside>
      )}

      {/* Global Classic Leaderboard Modal */}
      {showLeaderboard && !showLanding && (
        <div
          className="leaderboard-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Classifica Globale Modalità Classica"
          onClick={closeLeaderboard}
        >
          <div className="leaderboard-modal" onClick={(e) => e.stopPropagation()}>
            <div className="leaderboard-top-accent" />
            <div className="leaderboard-header">
              <div>
                <div className="leaderboard-eyebrow">MODALITÀ CLASSICA · TUTTI I GIOCATORI</div>
                <h2 className="leaderboard-title">CLASSIFICA GLOBALE</h2>
              </div>
              <button
                className="btn-close leaderboard-close"
                onClick={closeLeaderboard}
                aria-label="Chiudi classifica"
              >
                ✕
              </button>
            </div>

            <div className="leaderboard-body">
              {leaderboardLoading && leaderboardEntries.length === 0 ? (
                <div className="leaderboard-empty">Caricamento classifica...</div>
              ) : leaderboardError && leaderboardEntries.length === 0 ? (
                <div className="leaderboard-empty">{leaderboardError}</div>
              ) : leaderboardEntries.length === 0 ? (
                <div className="leaderboard-empty">
                  <div className="leaderboard-empty-diamond" />
                  <strong>Nessun record ancora salvato</strong>
                  <span>Completa una partita in Classica e inserisci il tuo nome per inaugurare il podio.</span>
                </div>
              ) : (
                <ol className="leaderboard-list">
                  {leaderboardEntries.map((entry, idx) => {
                    const rank = idx + 1;
                    const isRecent = savedRecord?.entryId === entry.id;
                    const rankClass =
                      rank === 1
                        ? 'rank-badge-gold'
                        : rank === 2
                          ? 'rank-badge-silver'
                          : rank === 3
                            ? 'rank-badge-bronze'
                            : 'rank-badge-std';
                    return (
                      <li
                        key={entry.id}
                        className={`leaderboard-row ${rank <= 3 ? `leaderboard-row-top${rank}` : ''} ${isRecent ? 'leaderboard-row-highlight' : ''}`}
                      >
                        <span className={`rank-badge ${rankClass}`}>
                          <span>{rank}</span>
                        </span>
                        <div className="leaderboard-player">
                          <div className="leaderboard-name-line">
                            <span className="leaderboard-name">{entry.name}</span>
                            {isRecent && <span className="leaderboard-you-tag">NUOVO</span>}
                          </div>
                          <span className="leaderboard-meta">
                            {entry.fruitsSliced} frutti
                            {entry.maxCombo >= 3 ? ` · Combo ${entry.maxCombo}x` : ''}
                          </span>
                        </div>
                        <div className="leaderboard-score">
                          <strong>{entry.score}</strong>
                          <span>PT</span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className="leaderboard-footer">
              <span>
                {leaderboardTotal > 0
                  ? `${leaderboardTotal} ${leaderboardTotal === 1 ? 'record salvato' : 'record salvati'}`
                  : 'Pronto per il primo record'}
              </span>
              <button
                type="button"
                className="leaderboard-refresh-btn"
                onClick={() => void refreshLeaderboard()}
                disabled={leaderboardLoading}
              >
                {leaderboardLoading ? 'Aggiorno...' : 'Aggiorna'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Settings & Sensor Calibration Drawer */}
      {showSettings && !showLanding && (
        <aside className="lab-drawer">
          <div className="lab-header">
            <h2>Impostazioni</h2>
            <button className="btn-close" onClick={() => setShowSettings(false)} aria-label="Chiudi impostazioni">
              ✕
            </button>
          </div>

          <div className="lab-section">
            <div className="lab-section-title">Controlli rapidi</div>
            <div className="settings-quick-grid">
              <button
                type="button"
                className={`btn-secondary ${!muted ? 'btn-setting-on' : ''}`}
                onClick={toggleMute}
              >
                {muted ? 'Audio: Muto' : 'Audio: Attivo'}
              </button>

              {telemetry.controllerConnected && (
                <button type="button" className="btn-secondary" onClick={handleRecenter}>
                  Ricentra mirino (C)
                </button>
              )}

              {!telemetry.controllerConnected && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    soundRef.current?.unlock();
                    setShowSettings(false);
                    setShowQrModal(true);
                  }}
                >
                  Collega iPhone (QR)
                </button>
              )}

              <button
                type="button"
                className={`btn-secondary ${tuning.mouseMode ? 'btn-setting-on' : ''}`}
                onClick={() => updateTuning({ mouseMode: !tuning.mouseMode })}
              >
                {tuning.mouseMode ? 'Mouse: ON (M)' : 'Mouse: OFF (M)'}
              </button>
            </div>
          </div>

          <div className="lab-section">
            <div className="lab-section-title">Connessione & Telemetria</div>
            <div className="lab-grid-stats">
              <div className="stat-box">
                <span>Trasporto</span>
                <strong>{transportLabel}</strong>
              </div>
              <div className="stat-box">
                <span>RTT Ping</span>
                <strong>{telemetry.rttMs} ms</strong>
              </div>
              <div className="stat-box">
                <span>Frequenza</span>
                <strong>{telemetry.hz} Hz</strong>
              </div>
              <div className="stat-box">
                <span>Persi</span>
                <strong>{telemetry.droppedPackets}</strong>
              </div>
            </div>

            <label className="lab-toggle">
              <input
                type="checkbox"
                checked={telemetry.preferWebRTC}
                onChange={(e) => transportRef.current?.setPreferWebRTC(e.target.checked)}
              />
              <span>Usa WebRTC DataChannel P2P</span>
            </label>

            <div className="mono-readout">
              <div>
                Yaw / Pitch / Roll:{' '}
                <strong>
                  {readout.yawDeg.toFixed(1)}° / {readout.pitchDeg.toFixed(1)}° / {readout.rollDeg.toFixed(1)}°
                </strong>
              </div>
              <div>
                Velocità: <strong>{readout.speed.toFixed(2)}</strong>/s{' '}
                {readout.isSlashing ? <span className="tag-slash">SLASH</span> : null}
              </div>
              <div>
                Gyro: <strong>{readout.angularSpeedDeg.toFixed(0)}°/s</strong> • Accel:{' '}
                <strong>{readout.linearAccelMag.toFixed(1)} m/s²</strong>
              </div>
            </div>
          </div>

          <div className="lab-section">
            <div className="lab-section-title">Taratura 1€ Filter & Sensibilità</div>

            <label className="slider-row">
              <div className="slider-label">
                <span>Cono Orizzontale</span>
                <strong>±{tuning.halfFovXDeg.toFixed(0)}°</strong>
              </div>
              <input
                type="range"
                min={14}
                max={48}
                step={1}
                value={tuning.halfFovXDeg}
                onChange={(e) => updateTuning({ halfFovXDeg: Number(e.target.value) })}
              />
            </label>

            <label className="slider-row">
              <div className="slider-label">
                <span>minCutoff (stabilità)</span>
                <strong>{tuning.minCutoff.toFixed(2)} Hz</strong>
              </div>
              <input
                type="range"
                min={0.3}
                max={5.0}
                step={0.1}
                value={tuning.minCutoff}
                onChange={(e) => updateTuning({ minCutoff: Number(e.target.value) })}
              />
            </label>

            <label className="slider-row">
              <div className="slider-label">
                <span>beta (reattività)</span>
                <strong>{tuning.beta.toFixed(1)}</strong>
              </div>
              <input
                type="range"
                min={0}
                max={24}
                step={0.5}
                value={tuning.beta}
                onChange={(e) => updateTuning({ beta: Number(e.target.value) })}
              />
            </label>

            <label className="slider-row">
              <div className="slider-label">
                <span>Soglia Auto-Slash</span>
                <strong>{tuning.slashSpeedThreshold.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min={0.5}
                max={3.2}
                step={0.05}
                value={tuning.slashSpeedThreshold}
                onChange={(e) => updateTuning({ slashSpeedThreshold: Number(e.target.value) })}
              />
            </label>
          </div>

          <div className="lab-actions">
            <button
              className="btn-secondary"
              onClick={() => updateTuning({ ...DEFAULT_TUNING, mouseMode: tuning.mouseMode })}
            >
              Reset Default
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}
