import type {
  LeaderboardResponse,
  LeaderboardSubmitRequest,
  LeaderboardSubmitResponse,
} from '../../shared/leaderboard.js';

export async function fetchClassicLeaderboard(limit = 50): Promise<LeaderboardResponse> {
  const res = await fetch(`/api/leaderboard/classic?limit=${encodeURIComponent(String(limit))}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Impossibile caricare la classifica');
  }
  return (await res.json()) as LeaderboardResponse;
}

export async function submitClassicRecord(
  payload: LeaderboardSubmitRequest,
): Promise<LeaderboardSubmitResponse> {
  const res = await fetch('/api/leaderboard/classic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as LeaderboardSubmitResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? 'Errore nel salvataggio del record');
  }
  return data;
}
