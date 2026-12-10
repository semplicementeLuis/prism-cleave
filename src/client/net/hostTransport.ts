import {
  decodePingPacket,
  decodeSensorPacket,
  encodeFeedbackPacket,
  encodePingPacket,
  PACKET_PING,
  PACKET_PONG,
  PACKET_SENSOR,
  type SensorPacket,
} from '../../shared/protocol.js';
import type { GameCommandAction, GameStatePayload, SignalMessage } from '../../shared/protocol.js';

export type TransportMode = 'none' | 'ws' | 'webrtc';

export interface TelemetrySnapshot {
  wsConnected: boolean;
  controllerConnected: boolean;
  roomId: string | null;
  transport: TransportMode;
  rtcState: string;
  preferWebRTC: boolean;
  rttMs: number;
  hz: number;
  droppedPackets: number;
  totalPackets: number;
}

export interface HostTransportCallbacks {
  onTelemetry: (t: TelemetrySnapshot) => void;
  onSensorPacket: (packet: SensorPacket, receivedAtMs: number) => void;
  onGameCommand?: (action: GameCommandAction) => void;
  onError?: (msg: string) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export class HostTransport {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private callbacks: HostTransportCallbacks;
  private disposed = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private statsTimer: number | null = null;

  private roomId: string | null = null;
  private wsConnected = false;
  private controllerConnected = false;
  private preferWebRTC = true;
  private rtcState = 'idle';

  private pingSeq = 0;
  private rttMs = 0;
  private lastSensorSeq = -1;
  private packetsInWindow = 0;
  private hz = 0;
  private droppedPackets = 0;
  private totalPackets = 0;
  private lastGameState: GameStatePayload | null = null;

  constructor(callbacks: HostTransportCallbacks, savedRoomId?: string) {
    this.callbacks = callbacks;
    if (savedRoomId) this.roomId = savedRoomId;
  }

  start(): void {
    this.disposed = false;
    this.connectWs();

    this.pingTimer = window.setInterval(() => this.sendPing(), 450);
    this.statsTimer = window.setInterval(() => {
      this.hz = this.packetsInWindow;
      this.packetsInWindow = 0;
      this.emitTelemetry();
    }, 1000);
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    if (this.statsTimer !== null) window.clearInterval(this.statsTimer);
    this.closeRtc();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  setPreferWebRTC(prefer: boolean): void {
    if (this.preferWebRTC === prefer) return;
    this.preferWebRTC = prefer;
    if (!prefer) {
      this.closeRtc();
    } else if (this.controllerConnected) {
      void this.initiateWebRTC();
    }
    this.emitTelemetry();
  }

  getActiveTransport(): TransportMode {
    if (!this.controllerConnected) return 'none';
    if (this.preferWebRTC && this.dc && this.dc.readyState === 'open') return 'webrtc';
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return 'ws';
    return 'none';
  }

  sendGameState(state: GameStatePayload): void {
    const prev = this.lastGameState;
    if (
      prev &&
      prev.phase === state.phase &&
      prev.mode === state.mode &&
      prev.score === state.score &&
      prev.best === state.best
    ) {
      return;
    }
    this.lastGameState = { ...state };
    if (this.controllerConnected) {
      this.sendSignal({ type: 'game_state', ...state });
    }
  }

  sendFeedback(kind: number, intensity = 1, detail = 0, flags = 0): void {
    const buf = encodeFeedbackPacket({ kind, intensity, detail, flags });
    if (this.preferWebRTC && this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(buf);
        return;
      } catch {
        // fallback to ws
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(buf);
    }
  }

  private emitTelemetry(): void {
    this.callbacks.onTelemetry({
      wsConnected: this.wsConnected,
      controllerConnected: this.controllerConnected,
      roomId: this.roomId,
      transport: this.getActiveTransport(),
      rtcState: this.rtcState,
      preferWebRTC: this.preferWebRTC,
      rttMs: this.rttMs,
      hz: this.hz,
      droppedPackets: this.droppedPackets,
      totalPackets: this.totalPackets,
    });
  }

  private connectWs(): void {
    if (this.disposed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.wsConnected = true;
      const createMsg: SignalMessage = { type: 'host_create', roomId: this.roomId ?? undefined };
      ws.send(JSON.stringify(createMsg));
      this.emitTelemetry();
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this.handleBinaryPayload(ev.data);
        return;
      }
      if (typeof ev.data === 'string') {
        this.handleSignal(ev.data);
      }
    };

    ws.onclose = () => {
      this.wsConnected = false;
      this.controllerConnected = false;
      this.closeRtc();
      this.emitTelemetry();
      if (!this.disposed) {
        this.reconnectTimer = window.setTimeout(() => this.connectWs(), 1500);
      }
    };

    ws.onerror = () => {
      // handled on close
    };
  }

  private sendSignal(msg: SignalMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private handleSignal(raw: string): void {
    let msg: SignalMessage;
    try {
      msg = JSON.parse(raw) as SignalMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'room_created':
        this.roomId = msg.roomId;
        this.emitTelemetry();
        break;

      case 'peer_connected':
        if (msg.role === 'controller') {
          this.controllerConnected = true;
          this.lastSensorSeq = -1;
          this.droppedPackets = 0;
          this.totalPackets = 0;
          this.emitTelemetry();
          if (this.lastGameState) {
            this.sendSignal({ type: 'game_state', ...this.lastGameState });
          }
          if (this.preferWebRTC) {
            void this.initiateWebRTC();
          }
        }
        break;

      case 'peer_disconnected':
        if (msg.role === 'controller') {
          this.controllerConnected = false;
          this.rttMs = 0;
          this.hz = 0;
          this.closeRtc();
          this.emitTelemetry();
        }
        break;

      case 'rtc_answer':
        if (this.pc) {
          void this.pc
            .setRemoteDescription({ type: 'answer', sdp: msg.sdp })
            .catch(() => this.closeRtc());
        }
        break;

      case 'rtc_ice':
        if (this.pc && msg.candidate) {
          void this.pc
            .addIceCandidate(msg.candidate as RTCIceCandidateInit)
            .catch(() => {
              // ignore stale candidate
            });
        }
        break;

      case 'game_command':
        this.callbacks.onGameCommand?.(msg.action);
        break;

      case 'error':
        this.callbacks.onError?.(msg.message);
        break;

      default:
        break;
    }
  }

  private async initiateWebRTC(): Promise<void> {
    this.closeRtc();
    if (typeof RTCPeerConnection === 'undefined') {
      this.rtcState = 'unsupported';
      this.emitTelemetry();
      return;
    }

    try {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      this.pc = pc;
      this.rtcState = 'connecting';
      this.emitTelemetry();

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this.sendSignal({ type: 'rtc_ice', candidate: ev.candidate.toJSON() });
        }
      };

      pc.onconnectionstatechange = () => {
        this.rtcState = pc.connectionState;
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.closeRtc();
        }
        this.emitTelemetry();
      };

      // UDP-like DataChannel: zero head-of-line blocking on Wi-Fi packet loss
      const dc = pc.createDataChannel('sensors', {
        ordered: false,
        maxRetransmits: 0,
      });
      dc.binaryType = 'arraybuffer';
      this.dc = dc;

      dc.onopen = () => {
        this.rtcState = 'connected';
        this.emitTelemetry();
        this.sendPing();
      };

      dc.onclose = () => {
        if (this.dc === dc) {
          this.dc = null;
          this.rtcState = 'fallback-ws';
          this.emitTelemetry();
        }
      };

      dc.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          this.handleBinaryPayload(ev.data);
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (offer.sdp) {
        this.sendSignal({ type: 'rtc_offer', sdp: offer.sdp });
      }
    } catch {
      this.rtcState = 'fallback-ws';
      this.closeRtc();
      this.emitTelemetry();
    }
  }

  private closeRtc(): void {
    if (this.dc) {
      try {
        this.dc.close();
      } catch {
        // ignore
      }
      this.dc = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    if (this.rtcState !== 'fallback-ws' && this.rtcState !== 'unsupported') {
      this.rtcState = 'idle';
    }
  }

  private sendPing(): void {
    if (!this.controllerConnected) return;
    const id = ++this.pingSeq;
    const now = Math.floor(performance.now()) >>> 0;
    const buf = encodePingPacket(PACKET_PING, { id, sentAtMs: now });

    if (this.preferWebRTC && this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(buf);
        return;
      } catch {
        // fallback to ws
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(buf);
    }
  }

  private handleBinaryPayload(buf: ArrayBuffer): void {
    if (buf.byteLength < 1) return;
    const view = new DataView(buf);
    const type = view.getUint8(0);

    if (type === PACKET_SENSOR) {
      const pkt = decodeSensorPacket(buf);
      if (!pkt) return;

      // Reject out-of-order packets from unordered UDP channel; allow reset on reconnect
      if (this.lastSensorSeq >= 0) {
        const delta = pkt.seq - this.lastSensorSeq;
        if (delta <= 0 && !(pkt.seq < 20 && this.lastSensorSeq > 60)) {
          return;
        }
        if (delta > 1 && delta < 120) {
          this.droppedPackets += delta - 1;
        }
      }
      this.lastSensorSeq = pkt.seq;
      this.packetsInWindow++;
      this.totalPackets++;
      this.callbacks.onSensorPacket(pkt, performance.now());
      return;
    }

    if (type === PACKET_PONG) {
      const pong = decodePingPacket(buf);
      if (!pong) return;
      const now = Math.floor(performance.now()) >>> 0;
      const rawRtt = (now - pong.sentAtMs) >>> 0;
      if (rawRtt < 2000) {
        // Light exponential smoothing on display RTT
        this.rttMs = this.rttMs === 0 ? rawRtt : Math.round(this.rttMs * 0.6 + rawRtt * 0.4);
        this.emitTelemetry();
      }
    }
  }
}
