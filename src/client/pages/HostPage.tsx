import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  LEADERBOARD_MAX_NAME_LEN,
  sanitizePlayerName,
  type LeaderboardEntry,
} from '../../shared/leaderboard.js';
import {
  FEEDBACK_CALIBRATED,
  FLAG_HOLD_MODE,
  FLAG_RECENTER,
  FLAG_TOUCH_DOWN,
} from '../../shared/protocol.js';
import { SoundEngine } from '../audio/soundEngine.js';
import { FruitNinjaEngine } from '../games/fruitNinja/engine.js';
import {
  computeLandingLayout,
  gameOverDock,
  LANDING_DEFAULT_MODULES,
  LANDING_SLAB_EXP,
  LANDING_SLAB_JAG,
  LANDING_SLAB_THICK,
  PLAQUE_H,
  PLAQUE_W,
  type Box,
} from '../games/fruitNinja/layout.js';
import { landingPlateMessage, landingQrState, landingStatus } from '../ui/landingModel.js';
import {
  COACH_DONE_MS,
  COACH_HIDDEN,
  coachAfterDone,
  coachOnLink,
  coachOnRecenter,
  coachSkip,
  coachVisible,
  type CoachState,
} from '../ui/coachModel.js';
import { RecenterCoach } from '../ui/RecenterCoach.js';
import { StoneSlab, isPointInsideStoneSlab, useRockContourLayout } from '../ui/StoneSlab.js';
import { isTap } from '../games/fruitNinja/hud/pausePebble.js';
import { audioPebbleBox, audioPebbleSlot, mouseLabelVisible } from '../games/fruitNinja/hud/audioPebble.js';
import { uiScale } from '../world/rockSprite.js';
import {
  CONTROL_SLIDERS,
  connectionSummary,
  gestureWidthLabel,
  rangeFillPct,
  readAdvancedOpen,
  slashStrengthLabel,
  stabilityLabel,
  writeAdvancedOpen,
} from '../ui/settingsModel.js';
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

/** The plaque box the layout reserves (single source: layout.ts), as CSS variables. */
const PLAQUE_SIZE_STYLE = { '--plaque-h': `${PLAQUE_H}px`, '--plaque-max-w': `${PLAQUE_W}px` } as React.CSSProperties;

/** Absolute CSS box from a layout box (optionally relative to a parent box origin). */
function boxStyle(b: Box, ox = 0, oy = 0): React.CSSProperties {
  return { left: `${b.left - ox}px`, top: `${b.top - oy}px`, width: `${b.right - b.left}px`, height: `${b.bottom - b.top}px` };
}

/** Grace for the first socket attempt before the landing says the server can't be reached. */
const SERVER_GRACE_MS = 3000;

/** Place the menu plaque under the cards (top + scale from the engine's card layout). DOM only. */
function applyPlaque(el: HTMLElement, p: { top: number; scale: number } | null): void {
  if (!p) return;
  const top = `${Math.round(p.top)}px`;
  const scale = p.scale.toFixed(3);
  if (el.style.top !== top) el.style.top = top;
  if (el.style.getPropertyValue('--plaque-scale') !== scale) el.style.setProperty('--plaque-scale', scale);
}

/** Which canvas pebble a pointer is on: the top-right gear/pause one or the top-left audio one. */
type PebbleId = 'gear' | 'audio';

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Engraved X used by the stone panels' close buttons. */
function EngravedCloseGlyph() {
  return (
    <svg className="leaderboard-close-svg" width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      {/* Lower-right lit stone lip */}
      <path
        d="M9.5 3.8 L23.5 4.8 L29.2 10.6 L28.4 22.8 L22.6 28.6 L9.4 27.8 L3.8 21.4 L4.6 10.2 Z"
        transform="translate(0.8 0.9)"
        stroke="rgba(224, 232, 255, 0.16)"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Chiseled stone recess */}
      <path
        className="leaderboard-close-cavity"
        d="M9.5 3.8 L23.5 4.8 L29.2 10.6 L28.4 22.8 L22.6 28.6 L9.4 27.8 L3.8 21.4 L4.6 10.2 Z"
        fill="rgba(6, 5, 11, 0.56)"
        stroke="rgba(4, 3, 8, 0.88)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Engraved X */}
      <path
        d="M12.2 12.2 L19.8 19.8 M19.8 12.2 L12.2 19.8"
        stroke="rgba(4, 3, 8, 0.9)"
        strokeWidth="2.1"
        strokeLinecap="round"
        transform="translate(0 -0.7)"
      />
      <path
        className="leaderboard-close-mark"
        d="M12.2 12.2 L19.8 19.8 M19.8 12.2 L12.2 19.8"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  );
}

const STORAGE_PLAYER_NAME = 'prism_cleave_player_name';
const LEGACY_PLAYER_NAME = 'gyro_dojo_player_name';

export function HostPage() {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const pipelineRef = useRef<ControllerPipeline | null>(null);
  const engineRef = useRef<FruitNinjaEngine | null>(null);
  const transportRef = useRef<HostTransport | null>(null);
  const showSettingsRef = useRef(false);
  const settingsDrawerRef = useRef<HTMLElement | null>(null);
  const showLeaderboardRef = useRef(false);
  const showLandingRef = useRef(true);
  /** The recenter coach is up: game input is suspended under it, like under the other overlays. */
  const coachOpenRef = useRef(false);
  const phoneLinkedRef = useRef(false);
  const mouseDownRef = useRef(false);
  const rendererRef = useRef<FruitNinjaRenderer | null>(null);
  const pebbleDownRef = useRef<{ x: number; y: number; id: PebbleId } | null>(null);
  const mutedRef = useRef(false);
  const lastAutoUnlockMsRef = useRef(0);
  const advancedOpenRef = useRef(false);
  const plaqueRef = useRef<HTMLButtonElement | null>(null);
  const dockTabletRef = useRef<HTMLElement | null>(null);
  const dockBodyRef = useRef<HTMLDivElement | null>(null);
  const modalTabletRef = useRef<HTMLDivElement | null>(null);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [publicOrigin, setPublicOrigin] = useState<string>(() => window.location.origin);
  const [qr, setQr] = useState<{ url: string; dataUrl: string; failed: boolean }>({ url: '', dataUrl: '', failed: false });
  const [serverGrace, setServerGrace] = useState<boolean>(false);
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
  const [audioBlocked, setAudioBlocked] = useState<boolean>(false);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(() => readAdvancedOpen(safeStorage()));
  const [viewportWidth, setViewportWidth] = useState<number>(() => window.innerWidth);
  const [viewportHeight, setViewportHeight] = useState<number>(() => window.innerHeight);
  const [tuning, setTuning] = useState<TuningConfig>({ ...DEFAULT_TUNING });
  const [hud, setHud] = useState<GameHudSnapshot | null>(null);
  const [coach, setCoach] = useState<CoachState>(COACH_HIDDEN);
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
    advancedOpenRef.current = advancedOpen;
  }, [advancedOpen]);

  useEffect(() => {
    showLandingRef.current = showLanding;
  }, [showLanding]);

  const coachOpen = !showLanding && coachVisible(coach);
  useEffect(() => {
    coachOpenRef.current = coachOpen;
  }, [coachOpen]);

  // after the "locked on" beat, let the coach go
  useEffect(() => {
    if (coach.kind !== 'done') return;
    const t = window.setTimeout(() => setCoach((prev) => coachAfterDone(prev, performance.now())), COACH_DONE_MS);
    return () => window.clearTimeout(t);
  }, [coach]);

  useEffect(() => {
    if (!showSettings || showLanding) return;
    const onOutsidePointerDown = (e: PointerEvent) => {
      const drawer = settingsDrawerRef.current;
      if (drawer && drawer.contains(e.target as Node)) return;
      if (rendererRef.current?.pausePebble.hitTest(e.clientX, e.clientY)) return;
      setShowSettings(false);
    };
    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    return () => window.removeEventListener('pointerdown', onOutsidePointerDown, true);
  }, [showSettings, showLanding]);

  const refreshLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const data = await fetchClassicLeaderboard(50);
      setLeaderboardEntries(data.entries);
      setLeaderboardTotal(data.totalCount);
    } catch {
      setLeaderboardError('Leaderboard is currently unavailable');
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const closeLeaderboard = useCallback(() => {
    setShowLeaderboard(false);
    engineRef.current?.refreshActiveOrbs();
  }, []);

  const toggleMute = useCallback(() => {
    const s = soundRef.current;
    const justAutoUnlocked = performance.now() - lastAutoUnlockMsRef.current < 500;
    if (!mutedRef.current && s && (s.isBlocked() || justAutoUnlocked)) {
      lastAutoUnlockMsRef.current = 0;
      void s.unlock().then((ok) => {
        setAudioBlocked(!mutedRef.current && s.isBlocked());
        if (ok) s.playCalibrate();
      });
      return;
    }
    void s?.unlock();
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    s?.setMuted(next);
    setAudioBlocked(!next && Boolean(s?.isBlocked()));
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

  // module count of the real code: the layout picks an integer px/module for it
  const qrModules = useMemo(() => {
    if (!controllerUrl) return LANDING_DEFAULT_MODULES;
    try {
      return QRCode.create(controllerUrl).modules.size;
    } catch {
      return LANDING_DEFAULT_MODULES;
    }
  }, [controllerUrl]);
  const landingLayout = useMemo(
    () => computeLandingLayout(viewportWidth, viewportHeight, qrModules),
    [viewportWidth, viewportHeight, qrModules],
  );
  // bitmap = exactly ppm px per module × an integer device factor: no fractional resampling
  const qrScale = landingLayout.qr.ppm * Math.max(1, Math.round(window.devicePixelRatio || 1));

  useEffect(() => {
    if (!controllerUrl) return;
    let cancelled = false;
    // dark modules on a transparent ground: the quartz plate is the light, the plate padding the quiet zone
    QRCode.toDataURL(controllerUrl, {
      scale: qrScale,
      margin: 0,
      color: { dark: '#0b0912ff', light: '#00000000' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQr({ url: controllerUrl, dataUrl, failed: false });
      })
      .catch(() => {
        if (!cancelled) setQr({ url: controllerUrl, dataUrl: '', failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [controllerUrl, qrScale]);

  useEffect(() => {
    const id = window.setTimeout(() => setServerGrace(true), SERVER_GRACE_MS);
    return () => window.clearTimeout(id);
  }, []);

  const qrState = landingQrState({
    wsConnected: telemetry.wsConnected,
    roomId: telemetry.roomId,
    qrDataUrl: qr.url === controllerUrl ? qr.dataUrl : '',
    qrFailed: qr.url === controllerUrl && qr.failed,
    graceOver: serverGrace,
  });
  const landingStatusLine = landingStatus(qrState, telemetry.controllerConnected);
  const plateMessage = landingPlateMessage(qrState);

  useEffect(() => {
    const sound = new SoundEngine();
    const pipeline = new ControllerPipeline();
    const renderer = new FruitNinjaRenderer();
    const webglCanvas = webglCanvasRef.current;
    const renderer3d = webglCanvas
      ? new Fruit3DRenderer(webglCanvas)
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
      onFeedback: (kind, intensity, detail, flags) =>
        transport.sendFeedback(kind, intensity ?? 1, detail ?? 0, flags ?? 0),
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
        if (t.controllerConnected && !phoneLinkedRef.current) {
          const phase = engine.getHudSnapshot().phase;
          const mouseMode = pipeline.getTuning().mouseMode;
          setCoach((prev) => coachOnLink(prev, performance.now(), phase, mouseMode));
        }
        phoneLinkedRef.current = t.controllerConnected;
      },
      onSensorPacket: (pkt, receivedAtMs) => {
        const canClickUi =
          !showLandingRef.current &&
          !coachOpenRef.current &&
          pipeline.state.calibrated &&
          !pipeline.getTuning().mouseMode;
        const holdMode = (pkt.flags & FLAG_HOLD_MODE) !== 0;
        const recenterReq = (pkt.flags & FLAG_RECENTER) !== 0;
        const holdPressStart =
          holdMode &&
          (pkt.flags & FLAG_TOUCH_DOWN) !== 0 &&
          !pipeline.state.touchDown;

        let clickedUi = false;
        if (canClickUi && (holdPressStart || (!holdMode && recenterReq))) {
          const px = pipeline.state.x * viewW;
          const py = pipeline.state.y * viewH;
          clickedUi = triggerPhoneCursorAction(px, py);
        }

        const didRecenter = pipeline.ingestSensorPacket(pkt, receivedAtMs, {
          suppressRecenter: clickedUi,
        });
        if (clickedUi || didRecenter) {
          if (didRecenter) {
            engine.triggerRecenterFlash();
            setCoach((prev) => coachOnRecenter(prev, performance.now()));
          }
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
    rendererRef.current = renderer;

    const syncAudioBlocked = () => {
      setAudioBlocked(!mutedRef.current && sound.isBlocked());
    };
    const unsubscribeAudioState = sound.subscribeState(syncAudioBlocked);
    sound.probe();
    syncAudioBlocked();

    const onGestureUnlock = (e: Event) => {
      if (!sound.isRunning()) {
        const wasBlocked = !mutedRef.current && sound.isBlocked();
        if (wasBlocked) {
          lastAutoUnlockMsRef.current = performance.now();
        }
        const fromPill = e.target instanceof Element && Boolean(e.target.closest('.audio-unlock-pill'));
        void sound.unlock().then((ok) => {
          syncAudioBlocked();
          if (ok && wasBlocked && fromPill) {
            sound.playCalibrate();
          }
        });
      }
    };
    const onVisibilityUnlock = () => {
      if (document.visibilityState === 'visible' && !sound.isRunning()) {
        sound.probe();
        syncAudioBlocked();
      }
    };
    window.addEventListener('pointerdown', onGestureUnlock, true);
    window.addEventListener('keydown', onGestureUnlock, true);
    window.addEventListener('touchstart', onGestureUnlock, true);
    window.addEventListener('click', onGestureUnlock, true);
    document.addEventListener('visibilitychange', onVisibilityUnlock);
    if (import.meta.env.DEV) {
      (window as unknown as { __prism?: unknown }).__prism = { engine, pipeline };
    }
    const initHud = engine.getHudSnapshot();
    setHud(initHud);
    syncGameStateToPhone(initHud);

    transport.start();

    const bgCanvas = bgCanvasRef.current;
    const canvas = canvasRef.current;
    const cursorCanvas = cursorCanvasRef.current;
    const bgCtx = bgCanvas?.getContext('2d', { alpha: false }) ?? null;
    const fgCtx = canvas?.getContext('2d') ?? null;
    const cursorCtx = cursorCanvas?.getContext('2d') ?? null;
    let viewW = window.innerWidth;
    let viewH = window.innerHeight;
    const triggerPhoneCursorAction = (px: number, py: number): boolean => {
      const modalOpen = showLeaderboardRef.current || showSettingsRef.current;
      if (!modalOpen) {
        if (renderer.pausePebble.hitTest(px, py)) {
          sound.unlock();
          renderer.pausePebble.triggerPress();
          if (renderer.pausePebble.mode === 'settings') {
            openOrToggleSettings();
          } else {
            engine.togglePause();
          }
          return true;
        }
        if (renderer.audioPebble.hitTest(px, py)) {
          sound.unlock();
          renderer.audioPebble.triggerPress();
          toggleMute();
          return true;
        }
      }

      const hit = document.elementFromPoint(px, py);
      const btn = hit?.closest('button');
      if (btn instanceof HTMLButtonElement && !btn.disabled) {
        sound.unlock();
        btn.click();
        return true;
      }
      if (showSettingsRef.current) {
        const rect = settingsDrawerRef.current?.getBoundingClientRect();
        const insideDrawer =
          rect && px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
        if (!insideDrawer) {
          setShowSettings(false);
          return true;
        }
      }
      return false;
    };
    type DwellTarget = 'gear' | 'audio' | HTMLButtonElement;
    const DWELL_CLICK_MS = 500;
    let dwellTarget: DwellTarget | null = null;
    let dwellStartMs = 0;
    let dwellTriggered = false;
    const findDwellTarget = (px: number, py: number, modalOpen: boolean): DwellTarget | null => {
      if (!modalOpen) {
        if (renderer.pausePebble.hitTest(px, py)) return 'gear';
        if (renderer.audioPebble.hitTest(px, py)) return 'audio';
        if (engine.getHudSnapshot().phase === 'playing') return null;
      }
      const btn = document.elementFromPoint(px, py)?.closest('button');
      if (btn instanceof HTMLButtonElement && !btn.disabled) return btn;
      return null;
    };
    let maxDpr = 1.5;
    const applyCanvasDpr = (w: number, h: number) => {
      if (!canvas || !bgCanvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const layers: Array<readonly [HTMLCanvasElement | null, CanvasRenderingContext2D | null]> = [
        [bgCanvas, bgCtx],
        [canvas, fgCtx],
        [cursorCanvas, cursorCtx],
      ];
      for (const [c, c2d] of layers) {
        if (!c) continue;
        c.width = Math.floor(w * dpr);
        c.height = Math.floor(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
        if (c2d) c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    const handleResize = () => {
      if (!canvas || !bgCanvas) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      viewW = w;
      viewH = h;
      applyCanvasDpr(w, h);
      renderer3d?.resize(w, h);
      pipeline.setAspect(w / h);
      engine.resize(w, h);
      setViewportWidth(w);
      setViewportHeight(h);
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
      } else if (e.key === 'a' || e.key === 'A') {
        toggleMute();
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
          setCoach((prev) => coachOnRecenter(prev, performance.now()));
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

    const onWindowPointerMove = (e: PointerEvent) => {
      if (!pipeline.getTuning().mouseMode) return;
      if (e.target === canvas) return;
      pipeline.ingestMouse(
        e.clientX / (viewW || 1),
        e.clientY / (viewH || 1),
        mouseDownRef.current,
        performance.now(),
        false,
      );
    };
    const onWindowPointerUp = () => {
      if (!pipeline.getTuning().mouseMode || !mouseDownRef.current) return;
      mouseDownRef.current = false;
      engine.resetBladeStroke();
      const s = pipeline.state;
      pipeline.ingestMouse(s.x, s.y, false, performance.now(), true);
    };
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);

    const readoutTimer = window.setInterval(() => {
      if (!showSettingsRef.current || !advancedOpenRef.current) return;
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
    let overlayClear = false;
    let avgFrameMs = 16.6;
    let lastDprCheckMs = lastMs;
    const frame = (nowMs: number) => {
      const frameMs = nowMs - lastMs;
      const dtSec = frameMs * 0.001;
      lastMs = nowMs;
      if (frameMs > 0 && frameMs < 100 && !showLandingRef.current) {
        avgFrameMs = avgFrameMs * 0.92 + frameMs * 0.08;
        if (nowMs - lastDprCheckMs > 1500 && (window.devicePixelRatio || 1) > 1) {
          lastDprCheckMs = nowMs;
          if (maxDpr > 1.0 && avgFrameMs > 22) {
            maxDpr = 1.0;
            applyCanvasDpr(viewW, viewH);
            renderer3d?.setMaxDpr(1.0);
          } else if (maxDpr < 1.5 && avgFrameMs < 13) {
            maxDpr = 1.5;
            applyCanvasDpr(viewW, viewH);
            renderer3d?.setMaxDpr(1.5);
          }
        }
      }
      pipeline.tick(nowMs);
      if (bgCtx && fgCtx && !showLandingRef.current) {
        const inputSuspended =
          showLeaderboardRef.current || showSettingsRef.current || coachOpenRef.current;
        if (pipeline.state.connected && pipeline.state.calibrated && !pipeline.getTuning().mouseMode) {
          const px = pipeline.state.x * viewW;
          const py = pipeline.state.y * viewH;
          renderer.pausePebble.hovered = !inputSuspended && renderer.pausePebble.hitTest(px, py);
          renderer.audioPebble.hovered = !inputSuspended && renderer.audioPebble.hitTest(px, py);
          if (plaqueRef.current) {
            const rect = plaqueRef.current.getBoundingClientRect();
            const overPlaque =
              !inputSuspended &&
              px >= rect.left &&
              px <= rect.right &&
              py >= rect.top &&
              py <= rect.bottom;
            plaqueRef.current.classList.toggle('is-gyro-hovered', overPlaque);
          }

          if (!pipeline.state.holdMode && !pipeline.state.isSlashing) {
            const target = findDwellTarget(px, py, inputSuspended);
            if (target) {
              if (target !== dwellTarget) {
                dwellTarget = target;
                dwellStartMs = nowMs;
                dwellTriggered = false;
                renderer.dwellProgress = 0;
              } else if (!dwellTriggered) {
                const elapsed = nowMs - dwellStartMs;
                renderer.dwellProgress = Math.min(1, elapsed / DWELL_CLICK_MS);
                if (elapsed >= DWELL_CLICK_MS) {
                  dwellTriggered = true;
                  renderer.dwellProgress = 0;
                  if (triggerPhoneCursorAction(px, py)) {
                    transport.sendFeedback(FEEDBACK_CALIBRATED, 1);
                  }
                }
              }
            } else {
              dwellTarget = null;
              dwellTriggered = false;
              renderer.dwellProgress = 0;
            }
          } else {
            dwellTarget = null;
            dwellTriggered = false;
            renderer.dwellProgress = 0;
          }
        } else {
          plaqueRef.current?.classList.remove('is-gyro-hovered');
          dwellTarget = null;
          dwellTriggered = false;
          renderer.dwellProgress = 0;
        }
        const scene = engine.update(dtSec, nowMs, pipeline.state, showSettingsRef.current, inputSuspended);
        renderer.renderBackground(bgCtx, scene);
        renderer3d?.render(scene);
        renderer.renderOverlay(fgCtx, scene);
        if (cursorCtx) renderer.renderCursor(cursorCtx, scene);
        // the DOM plaque moves in the same frame as the cards it hugs
        if (plaqueRef.current) applyPlaque(plaqueRef.current, engine.getMenuPlaque());
        overlayClear = false;
      } else if (bgCtx && fgCtx) {
        // QR landing: the menu's sky + title slab behind the DOM; the game layers stay empty
        renderer.renderLanding(bgCtx, viewW, viewH, nowMs);
        if (!overlayClear) {
          fgCtx.clearRect(0, 0, viewW, viewH);
          cursorCtx?.clearRect(0, 0, viewW, viewH);
          overlayClear = true;
        }
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(readoutTimer);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointerdown', onGestureUnlock, true);
      window.removeEventListener('keydown', onGestureUnlock, true);
      window.removeEventListener('touchstart', onGestureUnlock, true);
      window.removeEventListener('click', onGestureUnlock, true);
      document.removeEventListener('visibilitychange', onVisibilityUnlock);
      unsubscribeAudioState();
      sound.dispose();
      renderer3d?.dispose();
      rendererRef.current = null;
      transport.dispose();
    };
  }, [closeLeaderboard, openOrToggleSettings, toggleMute]);

  // UI-only state for the canvas audio pebble: pushed into the renderer, never through the HUD / phone path
  useEffect(() => {
    const pebble = rendererRef.current?.audioPebble;
    if (!pebble) return;
    pebble.muted = muted || audioBlocked;
    pebble.mouseMode = tuning.mouseMode;
  }, [muted, audioBlocked, tuning.mouseMode]);

  const updateTuning = (partial: Partial<TuningConfig>) => {
    setTuning((prev) => {
      const next = { ...prev, ...partial };
      pipelineRef.current?.setTuning(next);
      return next;
    });
  };

  /** The canvas pebble under a point (gear first: the two never overlap). */
  const pebbleAt = (x: number, y: number): PebbleId | null => {
    const r = rendererRef.current;
    if (r?.pausePebble.hitTest(x, y)) return 'gear';
    if (r?.audioPebble.hitTest(x, y)) return 'audio';
    return null;
  };

  const setPebblePressed = (id: PebbleId | null) => {
    const r = rendererRef.current;
    if (!r) return;
    r.pausePebble.pressed = id === 'gear';
    r.audioPebble.pressed = id === 'audio';
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    soundRef.current?.unlock();
    const hit = pebbleAt(e.clientX, e.clientY);
    if (hit) {
      pebbleDownRef.current = { x: e.clientX, y: e.clientY, id: hit };
      setPebblePressed(hit);
      return;
    }
    setPebblePressed(null);
    pebbleDownRef.current = null;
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
    const r = rendererRef.current;
    const over = pebbleAt(e.clientX, e.clientY);
    if (r) {
      r.pausePebble.hovered = over === 'gear';
      r.audioPebble.hovered = over === 'audio';
    }
    if (canvasRef.current) {
      canvasRef.current.style.cursor = over ? 'pointer' : 'crosshair';
    }
    if (pebbleDownRef.current && !isTap(pebbleDownRef.current, { x: e.clientX, y: e.clientY })) {
      pebbleDownRef.current = null;
      setPebblePressed(null);
    }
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

  const handleCanvasPointerUp = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    const down = pebbleDownRef.current;
    pebbleDownRef.current = null;
    setPebblePressed(null);
    const r = rendererRef.current;
    // a tap (not a blade swipe) that starts and ends on the same pebble
    if (down && e && r && isTap(down, { x: e.clientX, y: e.clientY }) && pebbleAt(e.clientX, e.clientY) === down.id) {
      if (down.id === 'audio') {
        r.audioPebble.triggerPress();
        toggleMute();
      } else {
        r.pausePebble.triggerPress();
        if (r.pausePebble.mode === 'settings') {
          openOrToggleSettings();
        } else {
          engineRef.current?.togglePause();
        }
      }
      return;
    }
    mouseDownRef.current = false;
    engineRef.current?.resetBladeStroke();
    if (pipelineRef.current?.getTuning().mouseMode) {
      const s = pipelineRef.current.state;
      pipelineRef.current.ingestMouse(s.x, s.y, false, performance.now(), true);
    }
  };

  const handleRecenter = () => {
    soundRef.current?.unlock();
    pipelineRef.current?.recenter();
    engineRef.current?.triggerRecenterFlash();
    transportRef.current?.sendFeedback(FEEDBACK_CALIBRATED, 1);
    setCoach((prev) => coachOnRecenter(prev, performance.now()));
  };

  const transportLabel =
    telemetry.transport === 'webrtc'
      ? 'P2P WebRTC'
      : telemetry.transport === 'ws'
        ? 'WS'
        : tuning.mouseMode
          ? 'Mouse'
          : 'Waiting';

  const connection = connectionSummary({
    controllerConnected: telemetry.controllerConnected,
    rttMs: telemetry.rttMs,
    mouseMode: tuning.mouseMode,
  });

  // the accessible button sits on the canvas audio pebble (same pure box the renderer draws at)
  const phase = hud?.phase ?? 'menu';
  const audioSlot = audioPebbleSlot(phase);
  const audioButtonBox = useMemo(() => {
    if (showLanding || audioSlot === 'hidden') return null;
    const b = audioPebbleBox(viewportWidth, uiScale(viewportWidth, viewportHeight), audioSlot);
    // the pebble's top face (same inset as its hit test)
    const u = b.w / 90;
    return { left: `${b.x + 7 * u}px`, top: `${b.y + 8 * u}px`, width: `${76 * u}px`, height: `${65 * u}px` };
  }, [showLanding, audioSlot, viewportWidth, viewportHeight]);
  const showMouseLabel = !showLanding && mouseLabelVisible(phase, tuning.mouseMode);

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
      setSaveError('Enter your name to save your score');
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
      setSaveError(err instanceof Error ? err.message : 'Error saving score');
    } finally {
      setSavingRecord(false);
    }
  };

  const classicDockStyle = useMemo(() => {
    // same reserve as the engine's card layout; dropped below the settings pebble when they meet
    const dock = gameOverDock(viewportWidth, viewportHeight);
    if (!dock) return undefined;
    return {
      left: `${dock.left}px`,
      right: 'auto',
      width: `${dock.right - dock.left}px`,
      top: `${dock.top}px`,
    };
  }, [viewportWidth, viewportHeight]);


  useRockContourLayout(
    dockTabletRef,
    dockBodyRef,
    [showLanding, hud?.phase, hud?.mode, hud?.score, savedRecord, leaderboardEntries, viewportWidth],
    { jag: 0.026, thickness: 13, grooveGap: 28, maxWidth: 286 },
  );

  useRockContourLayout(
    modalTabletRef,
    modalBodyRef,
    [showLanding, showLeaderboard, leaderboardEntries],
    { jag: 0.028, thickness: 14, grooveGap: 32, maxWidth: 344 },
  );

  return (
    <div className={`host-root ${showLanding ? 'is-landing' : ''}`}>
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
        onPointerLeave={() => handleCanvasPointerUp()}
      />
      {/* Layer 4: Top-most Blade Trail & Cursor Reticle (always above modals/HUD) */}
      <canvas ref={cursorCanvasRef} className="game-canvas game-canvas-cursor" />

      {/* Dedicated Bottom-Right Carved Stone Leaderboard Plaque */}
      {!showLanding && hud?.phase === 'menu' && (
        <button
          type="button"
          ref={(el) => {
            plaqueRef.current = el;
            if (el) applyPlaque(el, engineRef.current?.getMenuPlaque() ?? null);
          }}
          className="menu-leaderboard-plaque"
          style={PLAQUE_SIZE_STYLE}
          onClick={() => {
            soundRef.current?.unlock();
            setShowLeaderboard(true);
          }}
          title="Open Global Leaderboard (L key)"
        >
          <StoneSlab seed={73} jag={0.055} points={28} thickness={11} />
          <span className="plaque-inner">
            <span className="plaque-emblem" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 16 16" fill="none">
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
              <span className="plaque-eyebrow">LEADERBOARD</span>
              <span className="plaque-champion">
                {leaderboardEntries[0]
                  ? `#1 ${leaderboardEntries[0].name} · ${leaderboardEntries[0].score} PTS`
                  : 'Classic Podium'}
              </span>
            </span>
            <span className="plaque-kbd" aria-hidden="true">L</span>
          </span>
        </button>
      )}

      {/* Recenter how-to, the moment a phone links (closes on the first real Recenter) */}
      {coachOpen && <RecenterCoach done={coach.kind === 'done'} onSkip={() => setCoach(coachSkip())} />}

      {/* QR landing (spec §4.9): sky + title slab on the canvas behind, the stone and the quartz plate here */}
      {showLanding && (
        <div
          className="landing-screen"
          onClick={() => {
            soundRef.current?.unlock();
            if (telemetry.controllerConnected) setShowQrModal(false);
          }}
        >
          {/* the title itself is the canvas slab (shared with the menu); this names the page */}
          <h1 className="visually-hidden">Prism Cleave</h1>

          <p
            className="landing-instruction"
            style={{
              ...boxStyle(landingLayout.instruction),
              fontSize: `${landingLayout.instructionPx}px`,
              lineHeight: `${landingLayout.instruction.bottom - landingLayout.instruction.top}px`,
            }}
          >
            Scan the QR code with your iPhone to start
          </p>

          <div className="landing-slab" style={boxStyle(landingLayout.slab)} onClick={(e) => e.stopPropagation()}>
            <StoneSlab
              seed={89}
              jag={LANDING_SLAB_JAG}
              points={40}
              thickness={LANDING_SLAB_THICK}
              ex={LANDING_SLAB_EXP}
              ey={LANDING_SLAB_EXP}
              hairline="rgba(223, 232, 255, 0.16)"
            />
            <div
              className="landing-plate"
              style={boxStyle(landingLayout.plate, landingLayout.slab.left, landingLayout.slab.top)}
            >
              {plateMessage === null ? (
                <img
                  className="landing-qr-img"
                  src={qr.dataUrl}
                  alt="QR code to connect your iPhone as a controller: scan it with your camera"
                  width={landingLayout.qr.qrPx}
                  height={landingLayout.qr.qrPx}
                  draggable={false}
                  onError={() => setQr((prev) => ({ ...prev, dataUrl: '', failed: true }))}
                />
              ) : (
                <div className={`landing-plate-msg ${qrState === 'unreachable' ? 'is-error' : ''}`}>
                  <span className="landing-plate-title">{plateMessage}</span>
                  {qrState === 'unreachable' && <span className="landing-plate-sub">You can play with the mouse in the meantime</span>}
                </div>
              )}
            </div>
            <p
              className="landing-status"
              role="status"
              style={{
                ...boxStyle(landingLayout.status, landingLayout.slab.left, landingLayout.slab.top),
                fontSize: `${landingLayout.statusPx}px`,
              }}
            >
              <span className={`landing-gem is-${landingStatusLine.gem}`} aria-hidden="true" />
              <span>{landingStatusLine.text}</span>
            </p>
          </div>

          <button
            type="button"
            className="geo-pebble-btn landing-mouse-btn"
            style={{ ...boxStyle(landingLayout.mouse), fontSize: `${landingLayout.mousePx}px` }}
            aria-keyshortcuts="M"
            onClick={(e) => {
              e.stopPropagation();
              soundRef.current?.unlock();
              setShowQrModal(false);
              updateTuning({ mouseMode: true });
            }}
          >
            Play with Mouse <span className="geo-kbd" aria-hidden="true">M</span>
          </button>
        </div>
      )}

      {/* Classic Game Over: Right-Hand Carved Stone Leaderboard with inline Record Save */}
      {!showLanding && hud?.phase === 'gameover' && hud.mode === 'classic' && (
        <aside
          ref={dockTabletRef}
          className="gameover-leaderboard-dock stone-tablet"
          style={classicDockStyle}
          aria-label="Global Classic Mode Leaderboard"
        >
          <StoneSlab seed={57} jag={0.026} points={48} thickness={13} etchedBorder />
          <div className="stone-tablet-inner">
            <div className="leaderboard-header dock-header">
              <h2 className="leaderboard-title dock-title">LEADERBOARD</h2>
            </div>

            {(hud.stageIndex ?? 0) > 0 && (
              <div className="dock-stage-line" data-rock-fit>
                <span className="dock-stage-reached">
                  Stage {hud.stageIndex} · {hud.stageName}
                </span>
                <span className={hud.newStageRecord ? 'dock-stage-record is-new' : 'dock-stage-record'}>
                  {hud.newStageRecord ? 'New record' : `Best stage ${hud.bestStageClassic ?? hud.stageIndex}`}
                </span>
                {hud.deathCause && (
                  <span className="dock-stage-cause">{hud.deathCause === 'bomb' ? 'Bomb' : '3 missed fruits'}</span>
                )}
              </div>
            )}

            {hud.score > 0 && (
              <div className="dock-save-box" data-rock-fit>
                {savedRecord ? (
                  <div className="record-saved-row">
                    <span className="record-saved-badge">
                      <span className="record-diamond" />
                      Saved · #{savedRecord.rank}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="dock-save-meta">
                      <span className="dock-save-label">Save score</span>
                      <span className="dock-save-summary">
                        {projectedClassicRank !== null ? `#${projectedClassicRank} · ` : ''}
                        <strong>{hud.score}</strong> pts
                      </span>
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
                        placeholder="Your name..."
                        maxLength={LEADERBOARD_MAX_NAME_LEN}
                        autoComplete="nickname"
                        aria-label="Player name to save score"
                      />
                      <button
                        type="submit"
                        className="record-save-btn"
                        disabled={savingRecord || !sanitizePlayerName(playerName)}
                      >
                        {savingRecord ? '...' : 'Save'}
                      </button>
                    </form>
                  </>
                )}
                {saveError && <div className="record-save-error">{saveError}</div>}
              </div>
            )}

            <div ref={dockBodyRef} className="leaderboard-body dock-body">
              {leaderboardLoading && leaderboardEntries.length === 0 ? (
                <div className="leaderboard-empty">Loading...</div>
              ) : leaderboardError && leaderboardEntries.length === 0 ? (
                <div className="leaderboard-empty">{leaderboardError}</div>
              ) : leaderboardEntries.length === 0 ? (
                <div className="leaderboard-empty">
                  <div className="leaderboard-empty-diamond" />
                  <strong>No scores yet</strong>
                  <span>Enter your name above.</span>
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
                        data-rock-fit
                        className={`leaderboard-row ${rank <= 3 ? `leaderboard-row-top${rank}` : ''} ${isRecent ? 'leaderboard-row-highlight' : ''}`}
                      >
                        <span className={`rank-badge ${rankClass}`}>
                          <span>{rank}</span>
                        </span>
                        <div className="leaderboard-player">
                          <div className="leaderboard-name-line">
                            <span className="leaderboard-name">{entry.name}</span>
                            {isRecent && <span className="leaderboard-you-tag">YOU</span>}
                          </div>
                          <span className="leaderboard-meta">
                            {entry.fruitsSliced} {entry.fruitsSliced === 1 ? 'fruit' : 'fruits'}
                            {entry.maxCombo >= 3 ? ` · ${entry.maxCombo}x` : ''}
                          </span>
                        </div>
                        <div className="leaderboard-score">
                          <strong>{entry.score}</strong>
                          <span>pts</span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className="leaderboard-footer">
              <span>
                {leaderboardTotal > 0 ? `${leaderboardTotal} ${leaderboardTotal === 1 ? 'score' : 'scores'}` : 'No scores'}
              </span>
              <span className="leaderboard-footer-dot" aria-hidden="true">·</span>
              <button
                type="button"
                className="leaderboard-refresh-btn"
                onClick={() => void refreshLeaderboard()}
                disabled={leaderboardLoading}
              >
                {leaderboardLoading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Global Classic Leaderboard Carved Stone Modal */}
      {showLeaderboard && !showLanding && (
        <div
          className="leaderboard-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Global Classic Mode Leaderboard"
          onPointerDown={(e) => {
            if (!isPointInsideStoneSlab(modalTabletRef.current, e.clientX, e.clientY, { jag: 0.028, thickness: 14 })) {
              closeLeaderboard();
            }
          }}
        >
          <div
            ref={modalTabletRef}
            className="leaderboard-modal stone-tablet"
            onClick={(e) => e.stopPropagation()}
          >
            <StoneSlab seed={63} jag={0.028} points={46} thickness={14} etchedBorder />
            <div className="stone-tablet-inner">
              <div className="leaderboard-header">
                <h2 className="leaderboard-title">LEADERBOARD</h2>
                <button
                  type="button"
                  className="btn-close leaderboard-close"
                  onClick={closeLeaderboard}
                  aria-label="Close leaderboard"
                >
                  <EngravedCloseGlyph />
                </button>
              </div>

              <div ref={modalBodyRef} className="leaderboard-body">
                {leaderboardLoading && leaderboardEntries.length === 0 ? (
                  <div className="leaderboard-empty">Loading...</div>
                ) : leaderboardError && leaderboardEntries.length === 0 ? (
                  <div className="leaderboard-empty">{leaderboardError}</div>
                ) : leaderboardEntries.length === 0 ? (
                  <div className="leaderboard-empty">
                    <div className="leaderboard-empty-diamond" />
                    <strong>No scores yet</strong>
                    <span>Finish a Classic run to set the first score.</span>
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
                          data-rock-fit
                          className={`leaderboard-row ${rank <= 3 ? `leaderboard-row-top${rank}` : ''} ${isRecent ? 'leaderboard-row-highlight' : ''}`}
                        >
                          <span className={`rank-badge ${rankClass}`}>
                            <span>{rank}</span>
                          </span>
                          <div className="leaderboard-player">
                            <div className="leaderboard-name-line">
                              <span className="leaderboard-name">{entry.name}</span>
                              {isRecent && <span className="leaderboard-you-tag">YOU</span>}
                            </div>
                            <span className="leaderboard-meta">
                              {entry.fruitsSliced} {entry.fruitsSliced === 1 ? 'fruit' : 'fruits'}
                              {entry.maxCombo >= 3 ? ` · ${entry.maxCombo}x` : ''}
                            </span>
                          </div>
                          <div className="leaderboard-score">
                            <strong>{entry.score}</strong>
                            <span>pts</span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              <div className="leaderboard-footer">
                <span>
                  {leaderboardTotal > 0 ? `${leaderboardTotal} ${leaderboardTotal === 1 ? 'score' : 'scores'}` : 'No scores'}
                </span>
                <span className="leaderboard-footer-dot" aria-hidden="true">·</span>
                <button
                  type="button"
                  className="leaderboard-refresh-btn"
                  onClick={() => void refreshLeaderboard()}
                  disabled={leaderboardLoading}
                >
                  {leaderboardLoading ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Top-left audio pebble: drawn on the canvas, made accessible by this focusable button over it.
          pointer-events: none, so the mouse and the blade go to the canvas (tap-vs-swipe rule there). */}
      {audioBlocked && !muted && (
        <button
          type="button"
          className="audio-unlock-pill"
          onClick={(e) => {
            e.stopPropagation();
            const s = soundRef.current;
            if (!s) return;
            const wasBlocked = !mutedRef.current && s.isBlocked();
            void s.unlock().then((ok) => {
              setAudioBlocked(!mutedRef.current && s.isBlocked());
              if (ok && wasBlocked) s.playCalibrate();
            });
          }}
        >
          Click anywhere or press any key to enable audio
        </button>
      )}
      {audioButtonBox && (
        <button
          type="button"
          className="audio-pebble-a11y"
          style={audioButtonBox}
          aria-label={muted ? 'Audio muted' : audioBlocked ? 'Audio blocked — click to enable' : 'Audio on'}
          aria-keyshortcuts="A"
          title={muted ? 'Audio muted (A)' : audioBlocked ? 'Click to enable audio (A)' : 'Audio on (A)'}
          onClick={() => {
            rendererRef.current?.audioPebble.triggerPress();
            toggleMute();
          }}
          onFocus={() => {
            if (rendererRef.current) rendererRef.current.audioPebble.focused = true;
          }}
          onBlur={() => {
            if (rendererRef.current) rendererRef.current.audioPebble.focused = false;
          }}
        />
      )}
      {showMouseLabel && (
        <p className="visually-hidden">
          Mouse mode · play with an iPhone for the full experience
        </p>
      )}

      {/* Settings drawer: smooth still stone, Essentials + Advanced */}
      {showSettings && !showLanding && (
        <aside ref={settingsDrawerRef} className="lab-drawer geo-drawer" role="dialog" aria-label="Settings">
          <StoneSlab
            seed={91}
            jag={0.012}
            points={72}
            thickness={10}
            base="#121016"
            hairline="rgba(223, 232, 255, 0.14)"
            ex={0.2}
            ey={0.14}
            className="geo-drawer-stone"
          />
          <div className="geo-drawer-inner">
            <header className="geo-drawer-head">
              <h2 className="geo-drawer-title">Settings</h2>
              <button
                type="button"
                className="geo-close"
                autoFocus
                onClick={() => setShowSettings(false)}
                aria-label="Close settings"
              >
                <EngravedCloseGlyph />
              </button>
            </header>

            <section className="geo-section" aria-labelledby="geo-sec-connection">
              <h3 className="geo-section-title" id="geo-sec-connection">Connection</h3>
              <div className="geo-status">
                <span className={`geo-status-gem ${connection.lit ? 'is-lit' : ''}`} aria-hidden="true" />
                <span className="geo-status-text">{connection.text}</span>
              </div>
              <div className="geo-pebble-row">
                <button
                  type="button"
                  className="geo-pebble-btn"
                  onClick={() => {
                    soundRef.current?.unlock();
                    setShowSettings(false);
                    setShowQrModal(true);
                  }}
                >
                  Connect iPhone (QR)
                </button>
                <button
                  type="button"
                  className="geo-pebble-btn"
                  onClick={handleRecenter}
                  disabled={!telemetry.controllerConnected}
                  aria-keyshortcuts="C"
                  title={telemetry.controllerConnected ? 'Recenter reticle (C)' : 'Connect iPhone to recenter'}
                >
                  Recenter <span className="geo-kbd" aria-hidden="true">C</span>
                </button>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={tuning.mouseMode}
                aria-keyshortcuts="M"
                className={`geo-switch ${tuning.mouseMode ? 'is-on' : ''}`}
                onClick={() => updateTuning({ mouseMode: !tuning.mouseMode })}
              >
                <span className="geo-switch-label">Mouse</span>
                <span className="geo-switch-state">{tuning.mouseMode ? 'ON' : 'OFF'}</span>
                <span className="geo-socket" aria-hidden="true">
                  <span className="geo-socket-gem" />
                </span>
                <span className="geo-kbd" aria-hidden="true">M</span>
              </button>
            </section>

            <section className="geo-section" aria-labelledby="geo-sec-control">
              <h3 className="geo-section-title" id="geo-sec-control">Controls</h3>

              <div className="geo-slider">
                <div className="geo-slider-head">
                  <label htmlFor="geo-gesture">Gesture width</label>
                  <output htmlFor="geo-gesture">{gestureWidthLabel(tuning.halfFovXDeg)}</output>
                </div>
                <input
                  id="geo-gesture"
                  className="geo-range"
                  type="range"
                  {...CONTROL_SLIDERS.halfFovXDeg}
                  value={tuning.halfFovXDeg}
                  style={{ '--fill': `${rangeFillPct(tuning.halfFovXDeg, CONTROL_SLIDERS.halfFovXDeg)}%` } as React.CSSProperties}
                  aria-valuetext={gestureWidthLabel(tuning.halfFovXDeg)}
                  aria-describedby="geo-gesture-help"
                  onChange={(e) => updateTuning({ halfFovXDeg: Number(e.target.value) })}
                />
                <p className="geo-help" id="geo-gesture-help">How wide you sweep your wrist to cross the screen.</p>
              </div>

              <div className="geo-slider">
                <div className="geo-slider-head">
                  <label htmlFor="geo-stability">Stability</label>
                  <output htmlFor="geo-stability">{stabilityLabel(tuning.minCutoff)}</output>
                </div>
                <input
                  id="geo-stability"
                  className="geo-range"
                  type="range"
                  {...CONTROL_SLIDERS.minCutoff}
                  value={tuning.minCutoff}
                  style={{ '--fill': `${rangeFillPct(tuning.minCutoff, CONTROL_SLIDERS.minCutoff)}%` } as React.CSSProperties}
                  aria-valuetext={stabilityLabel(tuning.minCutoff)}
                  aria-describedby="geo-stability-help"
                  onChange={(e) => updateTuning({ minCutoff: Number(e.target.value) })}
                />
                <div className="geo-scale" id="geo-stability-help">
                  <span>steadier</span>
                  <span aria-hidden="true">↔</span>
                  <span>more responsive</span>
                </div>
              </div>

              <div className="geo-slider">
                <div className="geo-slider-head">
                  <label htmlFor="geo-slash">Slash strength</label>
                  <output htmlFor="geo-slash">{slashStrengthLabel(tuning.slashSpeedThreshold)}</output>
                </div>
                <input
                  id="geo-slash"
                  className="geo-range"
                  type="range"
                  {...CONTROL_SLIDERS.slashSpeedThreshold}
                  value={tuning.slashSpeedThreshold}
                  style={{ '--fill': `${rangeFillPct(tuning.slashSpeedThreshold, CONTROL_SLIDERS.slashSpeedThreshold)}%` } as React.CSSProperties}
                  aria-valuetext={slashStrengthLabel(tuning.slashSpeedThreshold)}
                  aria-describedby="geo-slash-help"
                  onChange={(e) => updateTuning({ slashSpeedThreshold: Number(e.target.value) })}
                />
                <p className="geo-help" id="geo-slash-help">How firm a swing must be to register a slice.</p>
              </div>

              <button
                type="button"
                className="geo-text-btn"
                onClick={() => updateTuning({ ...DEFAULT_TUNING, mouseMode: tuning.mouseMode })}
              >
                Reset defaults
              </button>
            </section>

            <details
              className="geo-advanced"
              open={advancedOpen}
              onToggle={(e) => {
                const open = e.currentTarget.open;
                setAdvancedOpen(open);
                writeAdvancedOpen(safeStorage(), open);
              }}
            >
              <summary className="geo-advanced-summary">
                <span className="geo-section-title">Advanced</span>
                <span className="geo-advanced-chevron" aria-hidden="true" />
              </summary>
              <div className="geo-advanced-body">
                <dl className="geo-stats">
                  <div>
                    <dt>Transport</dt>
                    <dd>{transportLabel}</dd>
                  </div>
                  <div>
                    <dt>RTT</dt>
                    <dd>{telemetry.rttMs} ms</dd>
                  </div>
                  <div>
                    <dt>Rate</dt>
                    <dd>{telemetry.hz} Hz</dd>
                  </div>
                  <div>
                    <dt>Dropped</dt>
                    <dd>{telemetry.droppedPackets}</dd>
                  </div>
                </dl>

                <button
                  type="button"
                  role="switch"
                  aria-checked={telemetry.preferWebRTC}
                  className={`geo-switch ${telemetry.preferWebRTC ? 'is-on' : ''}`}
                  onClick={() => transportRef.current?.setPreferWebRTC(!telemetry.preferWebRTC)}
                >
                  <span className="geo-switch-label">WebRTC P2P</span>
                  <span className="geo-switch-state">{telemetry.preferWebRTC ? 'ON' : 'OFF'}</span>
                  <span className="geo-socket" aria-hidden="true">
                    <span className="geo-socket-gem" />
                  </span>
                </button>

                <div className="geo-slider">
                  <div className="geo-slider-head">
                    <label htmlFor="geo-beta">Responsiveness (beta)</label>
                    <output htmlFor="geo-beta" className="geo-mono">{tuning.beta.toFixed(1)}</output>
                  </div>
                  <input
                    id="geo-beta"
                    className="geo-range"
                    type="range"
                    {...CONTROL_SLIDERS.beta}
                    value={tuning.beta}
                    style={{ '--fill': `${rangeFillPct(tuning.beta, CONTROL_SLIDERS.beta)}%` } as React.CSSProperties}
                    onChange={(e) => updateTuning({ beta: Number(e.target.value) })}
                  />
                </div>

                <div className="geo-readout">
                  <div>
                    Yaw / Pitch / Roll{' '}
                    <strong>
                      {readout.yawDeg.toFixed(1)}° / {readout.pitchDeg.toFixed(1)}° / {readout.rollDeg.toFixed(1)}°
                    </strong>
                  </div>
                  <div>
                    Speed <strong>{readout.speed.toFixed(2)}</strong>/s{' '}
                    {readout.isSlashing ? <span className="geo-tag-slash">SLASH</span> : null}
                  </div>
                  <div>
                    Gyro <strong>{readout.angularSpeedDeg.toFixed(0)}°/s</strong> · Accel{' '}
                    <strong>{readout.linearAccelMag.toFixed(1)} m/s²</strong>
                  </div>
                </div>
              </div>
            </details>
          </div>
        </aside>
      )}
    </div>
  );
}
