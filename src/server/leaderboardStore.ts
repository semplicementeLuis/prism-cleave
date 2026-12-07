import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareLeaderboardEntries,
  LEADERBOARD_MAX_ENTRIES,
  sanitizePlayerName,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardSubmitRequest,
  type LeaderboardSubmitResponse,
} from '../shared/leaderboard.js';

export class LeaderboardStore {
  private readonly filePath: string;
  private entries: LeaderboardEntry[] = [];

  constructor(dataDir: string, filename = 'leaderboard-classic.json') {
    this.filePath = path.join(dataDir, filename);
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.entries = [];
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        this.entries = [];
        return;
      }
      const clean: LeaderboardEntry[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Partial<LeaderboardEntry>;
        const name = sanitizePlayerName(rec.name);
        const score = typeof rec.score === 'number' && Number.isFinite(rec.score) ? Math.floor(rec.score) : 0;
        if (!name || score <= 0) continue;
        clean.push({
          id: typeof rec.id === 'string' && rec.id ? rec.id : crypto.randomUUID(),
          name,
          score,
          fruitsSliced:
            typeof rec.fruitsSliced === 'number' && Number.isFinite(rec.fruitsSliced)
              ? Math.max(0, Math.floor(rec.fruitsSliced))
              : 0,
          maxCombo:
            typeof rec.maxCombo === 'number' && Number.isFinite(rec.maxCombo)
              ? Math.max(0, Math.floor(rec.maxCombo))
              : 0,
          createdAt: typeof rec.createdAt === 'string' && rec.createdAt ? rec.createdAt : new Date().toISOString(),
        });
      }
      clean.sort(compareLeaderboardEntries);
      this.entries = clean.slice(0, LEADERBOARD_MAX_ENTRIES);
    } catch (err) {
      console.warn('[leaderboard] Failed loading leaderboard file, starting empty:', err);
      this.entries = [];
    }
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.entries, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  list(limit = 50): LeaderboardResponse {
    const safeLimit = Math.max(1, Math.min(LEADERBOARD_MAX_ENTRIES, Math.floor(limit)));
    return {
      entries: this.entries.slice(0, safeLimit),
      totalCount: this.entries.length,
    };
  }

  add(input: LeaderboardSubmitRequest): { ok: true; data: LeaderboardSubmitResponse } | { ok: false; error: string } {
    const name = sanitizePlayerName(input?.name);
    if (!name) {
      return { ok: false, error: 'Inserisci un nome valido (1-18 caratteri).' };
    }

    const score = typeof input?.score === 'number' && Number.isFinite(input.score) ? Math.floor(input.score) : 0;
    if (score < 1 || score > 99999) {
      return { ok: false, error: 'Il punteggio deve essere almeno 1.' };
    }

    const fruitsSliced =
      typeof input?.fruitsSliced === 'number' && Number.isFinite(input.fruitsSliced)
        ? Math.max(0, Math.min(99999, Math.floor(input.fruitsSliced)))
        : 0;
    const maxCombo =
      typeof input?.maxCombo === 'number' && Number.isFinite(input.maxCombo)
        ? Math.max(0, Math.min(999, Math.floor(input.maxCombo)))
        : 0;

    const entry: LeaderboardEntry = {
      id: crypto.randomUUID(),
      name,
      score,
      fruitsSliced,
      maxCombo,
      createdAt: new Date().toISOString(),
    };

    this.entries.push(entry);
    this.entries.sort(compareLeaderboardEntries);
    const rankIndex = this.entries.findIndex((e) => e.id === entry.id);
    if (this.entries.length > LEADERBOARD_MAX_ENTRIES) {
      this.entries = this.entries.slice(0, LEADERBOARD_MAX_ENTRIES);
    }
    this.saveToDisk();

    return {
      ok: true,
      data: {
        entry,
        rank: rankIndex >= 0 ? rankIndex + 1 : this.entries.length,
        entries: this.entries.slice(0, 50),
        totalCount: this.entries.length,
      },
    };
  }
}
