/*
 * What the QR landing shows (spec §4.9), as pure functions of the transport telemetry and the QR
 * generation result. No timers here: HostPage passes `graceOver` (a one-shot timeout after mount).
 */

/** ready: QR on the plate. connecting: no room yet. unreachable: the server can't be reached. */
export type LandingQrState = 'ready' | 'connecting' | 'unreachable';

export interface LandingQrInput {
  wsConnected: boolean;
  roomId: string | null;
  /** The data URL generated for the CURRENT controller URL ('' while none). */
  qrDataUrl: string;
  /** QR generation threw for the current controller URL. */
  qrFailed: boolean;
  /** The first connection attempt has had its grace time (the socket retries every 1.5 s). */
  graceOver: boolean;
}

export function landingQrState(i: LandingQrInput): LandingQrState {
  if (i.qrFailed) return 'unreachable';
  if (i.wsConnected && i.roomId && i.qrDataUrl) return 'ready';
  if (!i.wsConnected && i.graceOver) return 'unreachable';
  return 'connecting';
}

export interface LandingStatus {
  text: string;
  /** pulse: slowly breathing gem (waiting for the phone); lit: phone connected; off: dark socket. */
  gem: 'pulse' | 'lit' | 'off';
}

export function landingStatus(state: LandingQrState, controllerConnected: boolean): LandingStatus {
  if (controllerConnected) return { text: 'iPhone collegato', gem: 'lit' };
  if (state === 'ready') return { text: 'In attesa dell’iPhone…', gem: 'pulse' };
  if (state === 'unreachable') return { text: 'Nuovo tentativo in corso…', gem: 'off' };
  return { text: 'Connessione al server…', gem: 'off' };
}

/** Engraved message on the quartz plate when there is no QR to show (null: show the QR). */
export function landingPlateMessage(state: LandingQrState): string | null {
  if (state === 'unreachable') return 'Server non raggiungibile';
  if (state === 'connecting') return 'Preparazione del QR…';
  return null;
}
