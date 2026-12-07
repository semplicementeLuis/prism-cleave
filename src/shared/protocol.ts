export const PACKET_SENSOR = 0x01;
export const PACKET_PING = 0x02;
export const PACKET_PONG = 0x03;
export const PACKET_FEEDBACK = 0x04;

export const FLAG_TOUCH_DOWN = 1 << 0;
export const FLAG_HOLD_MODE = 1 << 1;
export const FLAG_RECENTER = 1 << 2;

export const SENSOR_PACKET_BYTES = 46;
export const PING_PACKET_BYTES = 9;
export const FEEDBACK_PACKET_BYTES = 6;

export const FEEDBACK_SLICE = 1;
export const FEEDBACK_COMBO = 2;
export const FEEDBACK_BOMB = 3;
export const FEEDBACK_MISS = 4;
export const FEEDBACK_CALIBRATED = 5;
export const FEEDBACK_GAME_START = 6;

export type GamePhaseMsg = 'menu' | 'playing' | 'paused' | 'gameover' | 'lab';
export type GameModeMsg = 'classic' | 'zen';
export type GameCommandAction = 'retry' | 'back_menu' | 'start_classic' | 'start_zen' | 'toggle_pause';

export interface GameStatePayload {
  phase: GamePhaseMsg;
  mode: GameModeMsg;
  score: number;
  best: number;
}

export interface SensorPacket {
  flags: number;
  seq: number;
  timestampMs: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  rotAlpha: number;
  rotBeta: number;
  rotGamma: number;
  linAccelMag: number;
  halfFovXDeg: number;
}

export interface PingPacket {
  id: number;
  sentAtMs: number;
}

export interface FeedbackPacket {
  kind: number;
  intensity: number;
}

export function encodeSensorPacket(p: SensorPacket, out?: ArrayBuffer): ArrayBuffer {
  const buf = out && out.byteLength >= SENSOR_PACKET_BYTES ? out : new ArrayBuffer(SENSOR_PACKET_BYTES);
  const view = new DataView(buf);
  view.setUint8(0, PACKET_SENSOR);
  view.setUint8(1, p.flags & 0xff);
  view.setUint32(2, p.seq >>> 0, true);
  view.setUint32(6, p.timestampMs >>> 0, true);
  view.setFloat32(10, p.qx, true);
  view.setFloat32(14, p.qy, true);
  view.setFloat32(18, p.qz, true);
  view.setFloat32(22, p.qw, true);
  view.setFloat32(26, p.rotAlpha, true);
  view.setFloat32(30, p.rotBeta, true);
  view.setFloat32(34, p.rotGamma, true);
  view.setFloat32(38, p.linAccelMag, true);
  view.setFloat32(42, p.halfFovXDeg, true);
  return buf;
}

export function decodeSensorPacket(buf: ArrayBufferLike, byteOffset = 0): SensorPacket | null {
  if (buf.byteLength - byteOffset < SENSOR_PACKET_BYTES) return null;
  const view = new DataView(buf, byteOffset, SENSOR_PACKET_BYTES);
  if (view.getUint8(0) !== PACKET_SENSOR) return null;
  return {
    flags: view.getUint8(1),
    seq: view.getUint32(2, true),
    timestampMs: view.getUint32(6, true),
    qx: view.getFloat32(10, true),
    qy: view.getFloat32(14, true),
    qz: view.getFloat32(18, true),
    qw: view.getFloat32(22, true),
    rotAlpha: view.getFloat32(26, true),
    rotBeta: view.getFloat32(30, true),
    rotGamma: view.getFloat32(34, true),
    linAccelMag: view.getFloat32(38, true),
    halfFovXDeg: view.getFloat32(42, true),
  };
}

export function encodePingPacket(type: typeof PACKET_PING | typeof PACKET_PONG, p: PingPacket): ArrayBuffer {
  const buf = new ArrayBuffer(PING_PACKET_BYTES);
  const view = new DataView(buf);
  view.setUint8(0, type);
  view.setUint32(1, p.id >>> 0, true);
  view.setUint32(5, p.sentAtMs >>> 0, true);
  return buf;
}

export function decodePingPacket(buf: ArrayBufferLike, byteOffset = 0): (PingPacket & { type: number }) | null {
  if (buf.byteLength - byteOffset < PING_PACKET_BYTES) return null;
  const view = new DataView(buf, byteOffset, PING_PACKET_BYTES);
  const type = view.getUint8(0);
  if (type !== PACKET_PING && type !== PACKET_PONG) return null;
  return {
    type,
    id: view.getUint32(1, true),
    sentAtMs: view.getUint32(5, true),
  };
}

export function encodeFeedbackPacket(p: FeedbackPacket): ArrayBuffer {
  const buf = new ArrayBuffer(FEEDBACK_PACKET_BYTES);
  const view = new DataView(buf);
  view.setUint8(0, PACKET_FEEDBACK);
  view.setUint8(1, p.kind & 0xff);
  view.setFloat32(2, p.intensity, true);
  return buf;
}

export function decodeFeedbackPacket(buf: ArrayBufferLike, byteOffset = 0): FeedbackPacket | null {
  if (buf.byteLength - byteOffset < FEEDBACK_PACKET_BYTES) return null;
  const view = new DataView(buf, byteOffset, FEEDBACK_PACKET_BYTES);
  if (view.getUint8(0) !== PACKET_FEEDBACK) return null;
  return {
    kind: view.getUint8(1),
    intensity: view.getFloat32(2, true),
  };
}

export type SignalMessage =
  | { type: 'host_create'; roomId?: string }
  | { type: 'room_created'; roomId: string }
  | { type: 'controller_join'; roomId: string }
  | { type: 'room_joined'; roomId: string }
  | { type: 'peer_connected'; role: 'host' | 'controller' }
  | { type: 'peer_disconnected'; role: 'host' | 'controller' }
  | { type: 'rtc_offer'; sdp: string }
  | { type: 'rtc_answer'; sdp: string }
  | { type: 'rtc_ice'; candidate: unknown }
  | ({ type: 'game_state' } & GameStatePayload)
  | { type: 'game_command'; action: GameCommandAction }
  | { type: 'error'; message: string };
