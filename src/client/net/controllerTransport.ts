import {
  decodeFeedbackPacket,
  decodePingPacket,
  encodePingPacket,
  encodeSensorPacket,
  PACKET_FEEDBACK,
  PACKET_PING,
  PACKET_PONG,
  SENSOR_PACKET_BYTES,
  type FeedbackPacket,
  type GameCommandAction,
  type GameStatePayload,
  type SensorPacket,
  type SignalMessage,
} from '../../shared/protocol.js';

export type ControllerConnStatus = 'connecting' | 'joined' | 'host_disconnected' | 'error';

export interface ControllerTransportStatus {
  status: ControllerConnStatus;
  transport: 'none' | 'ws' | 'webrtc';
  error: string | null;
}

export interface ControllerTransportCallbacks {
  onStatus: (s: ControllerTransportStatus) => void;
  onFeedback: (fb: FeedbackPacket) => void;
  onGameState?: (state: GameStatePayload) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export class ControllerTransport {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private roomId: string;
  private callbacks: ControllerTransportCallbacks;
  private disposed = false;
  private reconnectTimer: number | null = null;

  private status: ControllerConnStatus = 'connecting';
  private error: string | null = null;
  private sensorBuf = new ArrayBuffer(SENSOR_PACKET_BYTES);

  constructor(roomId: string, callbacks: ControllerTransportCallbacks) {
    this.roomId = roomId.trim().toUpperCase();
    this.callbacks = callbacks;
  }

  start(): void {
    this.disposed = false;
    this.connectWs();
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.closeRtc();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  getActiveTransport(): 'none' | 'ws' | 'webrtc' {
    if (this.status !== 'joined') return 'none';
    if (this.dc && this.dc.readyState === 'open') return 'webrtc';
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return 'ws';
    return 'none';
  }

  sendGameCommand(action: GameCommandAction): void {
    this.sendSignal({ type: 'game_command', action });
  }

  sendSensor(packet: SensorPacket): void {
    if (this.status !== 'joined') return;
    encodeSensorPacket(packet, this.sensorBuf);

    if (this.dc && this.dc.readyState === 'open') {
      if (this.dc.bufferedAmount < 2048) {
        try {
          this.dc.send(this.sensorBuf);
          return;
        } catch {
          // fallback to ws
        }
      } else {
        return; // drop frame instead of adding latency
      }
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 2048) {
      this.ws.send(this.sensorBuf);
    }
  }

  private emitStatus(): void {
    this.callbacks.onStatus({
      status: this.status,
      transport: this.getActiveTransport(),
      error: this.error,
    });
  }

  private connectWs(): void {
    if (this.disposed) return;
    this.status = 'connecting';
    this.error = null;
    this.emitStatus();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      const msg: SignalMessage = { type: 'controller_join', roomId: this.roomId };
      ws.send(JSON.stringify(msg));
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this.handleBinaryPayload(ev.data, 'ws');
        return;
      }
      if (typeof ev.data === 'string') {
        this.handleSignal(ev.data);
      }
    };

    ws.onclose = () => {
      this.closeRtc();
      if (!this.disposed) {
        if (this.status !== 'error') {
          this.status = 'connecting';
        }
        this.emitStatus();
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
      case 'room_joined':
        this.status = 'joined';
        this.error = null;
        this.emitStatus();
        break;

      case 'peer_connected':
        if (msg.role === 'host') {
          this.status = 'joined';
          this.error = null;
          this.emitStatus();
        }
        break;

      case 'peer_disconnected':
        if (msg.role === 'host') {
          this.status = 'host_disconnected';
          this.closeRtc();
          this.emitStatus();
        }
        break;

      case 'rtc_offer':
        void this.handleOffer(msg.sdp);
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

      case 'game_state':
        this.callbacks.onGameState?.({
          phase: msg.phase,
          mode: msg.mode,
          score: msg.score,
          best: msg.best,
        });
        break;

      case 'error':
        this.status = 'error';
        this.error = msg.message;
        this.emitStatus();
        break;

      default:
        break;
    }
  }

  private async handleOffer(sdp: string): Promise<void> {
    this.closeRtc();
    if (typeof RTCPeerConnection === 'undefined') return;

    try {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      this.pc = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this.sendSignal({ type: 'rtc_ice', candidate: ev.candidate.toJSON() });
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dc.binaryType = 'arraybuffer';
        this.dc = dc;

        dc.onopen = () => this.emitStatus();
        dc.onclose = () => {
          if (this.dc === dc) {
            this.dc = null;
            this.emitStatus();
          }
        };
        dc.onmessage = (mev) => {
          if (mev.data instanceof ArrayBuffer) {
            this.handleBinaryPayload(mev.data, 'webrtc');
          }
        };
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.closeRtc();
          this.emitStatus();
        }
      };

      await pc.setRemoteDescription({ type: 'offer', sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (answer.sdp) {
        this.sendSignal({ type: 'rtc_answer', sdp: answer.sdp });
      }
    } catch {
      this.closeRtc();
      this.emitStatus();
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
  }

  private handleBinaryPayload(buf: ArrayBuffer, channel: 'ws' | 'webrtc'): void {
    if (buf.byteLength < 1) return;
    const view = new DataView(buf);
    const type = view.getUint8(0);

    if (type === PACKET_PING) {
      const ping = decodePingPacket(buf);
      if (!ping) return;
      const pongBuf = encodePingPacket(PACKET_PONG, { id: ping.id, sentAtMs: ping.sentAtMs });
      if (channel === 'webrtc' && this.dc && this.dc.readyState === 'open') {
        try {
          this.dc.send(pongBuf);
          return;
        } catch {
          // fallback
        }
      }
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(pongBuf);
      }
      return;
    }

    if (type === PACKET_FEEDBACK) {
      const fb = decodeFeedbackPacket(buf);
      if (fb) this.callbacks.onFeedback(fb);
    }
  }
}
