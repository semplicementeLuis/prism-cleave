export interface LeaderboardEntry {
  id: string;
  name: string;
  score: number;
  fruitsSliced: number;
  maxCombo: number;
  createdAt: string;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  totalCount: number;
}

export interface LeaderboardSubmitRequest {
  name: string;
  score: number;
  fruitsSliced?: number;
  maxCombo?: number;
}

export interface LeaderboardSubmitResponse {
  entry: LeaderboardEntry;
  rank: number;
  entries: LeaderboardEntry[];
  totalCount: number;
}

export const LEADERBOARD_MAX_NAME_LEN = 18;
export const LEADERBOARD_MAX_ENTRIES = 100;

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LEADERBOARD_MAX_NAME_LEN);
}

export function compareLeaderboardEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.maxCombo !== a.maxCombo) return b.maxCombo - a.maxCombo;
  if (b.fruitsSliced !== a.fruitsSliced) return b.fruitsSliced - a.fruitsSliced;
  return a.createdAt.localeCompare(b.createdAt);
}
