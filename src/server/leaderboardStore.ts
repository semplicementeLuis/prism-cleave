import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  LEADERBOARD_MAX_ENTRIES,
  sanitizePlayerName,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardSubmitRequest,
  type LeaderboardSubmitResponse,
} from '../shared/leaderboard.js';
import { closeDatabase, openDatabase, vacuumBackup } from './database.js';

export type LeaderboardMode = 'classic' | 'zen';

interface LeaderboardRow {
  id: string;
  name: string;
  score: number;
  fruitsSliced: number;
  maxCombo: number;
  createdAt: string;
}

export class LeaderboardStore {
  private readonly db: DatabaseSync;
  private readonly stmtList: StatementSync;
  private readonly stmtCount: StatementSync;
  private readonly stmtInsert: StatementSync;
  private readonly stmtRank: StatementSync;
  private readonly stmtHealth: StatementSync;

  constructor(dataDir: string, dbFilename = 'prism-cleave.db') {
    const dbPath = path.join(dataDir, dbFilename);
    this.db = openDatabase(dbPath);

    this.stmtList = this.db.prepare(`
      SELECT
        id,
        name,
        score,
        fruits_sliced AS fruitsSliced,
        max_combo AS maxCombo,
        created_at AS createdAt
      FROM leaderboard_entries
      WHERE mode = ?
      ORDER BY score DESC, max_combo DESC, fruits_sliced DESC, created_at ASC
      LIMIT ?
    `);

    this.stmtCount = this.db.prepare(`
      SELECT COUNT(*) AS cnt FROM leaderboard_entries WHERE mode = ?
    `);

    this.stmtInsert = this.db.prepare(`
      INSERT INTO leaderboard_entries (id, mode, name, score, fruits_sliced, max_combo, ip_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.stmtRank = this.db.prepare(`
      SELECT COUNT(*) AS ahead
      FROM leaderboard_entries
      WHERE mode = ?
        AND (
          score > ?
          OR (score = ? AND max_combo > ?)
          OR (score = ? AND max_combo = ? AND fruits_sliced > ?)
          OR (score = ? AND max_combo = ? AND fruits_sliced = ? AND created_at < ?)
        )
    `);

    this.stmtHealth = this.db.prepare('SELECT 1 AS ok');

    this.migrateLegacyJsonIfPresent(path.join(dataDir, 'leaderboard-classic.json'));
  }

  private migrateLegacyJsonIfPresent(legacyPath: string): void {
    if (!fs.existsSync(legacyPath)) return;
    try {
      const raw = fs.readFileSync(legacyPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;

      const insertIgnore = this.db.prepare(`
        INSERT OR IGNORE INTO leaderboard_entries
          (id, mode, name, score, fruits_sliced, max_combo, ip_hash, created_at)
        VALUES (?, 'classic', ?, ?, ?, ?, NULL, ?)
      `);

      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Partial<LeaderboardEntry>;
          const name = sanitizePlayerName(rec.name);
          const score =
            typeof rec.score === 'number' && Number.isFinite(rec.score) ? Math.floor(rec.score) : 0;
          if (!name || score < 1 || score > 99999) continue;

          const fruitsSliced =
            typeof rec.fruitsSliced === 'number' && Number.isFinite(rec.fruitsSliced)
              ? Math.max(0, Math.min(99999, Math.floor(rec.fruitsSliced)))
              : 0;
          const maxCombo =
            typeof rec.maxCombo === 'number' && Number.isFinite(rec.maxCombo)
              ? Math.max(0, Math.min(999, Math.floor(rec.maxCombo)))
              : 0;
          const id = typeof rec.id === 'string' && rec.id ? rec.id : crypto.randomUUID();
          const createdAt =
            typeof rec.createdAt === 'string' && rec.createdAt
              ? rec.createdAt
              : new Date().toISOString();

          insertIgnore.run(id, name, score, fruitsSliced, maxCombo, createdAt);
        }
        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }

      fs.renameSync(legacyPath, `${legacyPath}.migrated.bak`);
    } catch (err) {
      console.warn('[leaderboard] Failed migrating legacy JSON leaderboard:', err);
    }
  }

  list(limit = 50, mode: LeaderboardMode = 'classic'): LeaderboardResponse {
    const safeLimit = Math.max(1, Math.min(LEADERBOARD_MAX_ENTRIES, Math.floor(limit)));
    const rows = this.stmtList.all(mode, safeLimit) as unknown as LeaderboardRow[];
    const countRow = this.stmtCount.get(mode) as { cnt: number } | undefined;
    return {
      entries: rows,
      totalCount: Number(countRow?.cnt ?? 0),
    };
  }

  add(
    input: LeaderboardSubmitRequest,
    opts?: { mode?: LeaderboardMode; ipHash?: string },
  ): { ok: true; data: LeaderboardSubmitResponse } | { ok: false; error: string } {
    const mode: LeaderboardMode = opts?.mode === 'zen' ? 'zen' : 'classic';
    const name = sanitizePlayerName(input?.name);
    if (!name) {
      return { ok: false, error: 'Please enter a valid name (1-18 characters).' };
    }

    const score =
      typeof input?.score === 'number' && Number.isFinite(input.score) ? Math.floor(input.score) : 0;
    if (score < 1 || score > 99999) {
      return { ok: false, error: 'Score must be at least 1.' };
    }

    const fruitsSliced =
      typeof input?.fruitsSliced === 'number' && Number.isFinite(input.fruitsSliced)
        ? Math.max(0, Math.min(99999, Math.floor(input.fruitsSliced)))
        : 0;
    const maxCombo =
      typeof input?.maxCombo === 'number' && Number.isFinite(input.maxCombo)
        ? Math.max(0, Math.min(999, Math.floor(input.maxCombo)))
        : 0;

    if (fruitsSliced > 0 && (score > fruitsSliced * 15 + 50 || maxCombo > fruitsSliced)) {
      return { ok: false, error: 'Invalid score stats.' };
    }

    const entry: LeaderboardEntry = {
      id: crypto.randomUUID(),
      name,
      score,
      fruitsSliced,
      maxCombo,
      createdAt: new Date().toISOString(),
    };

    this.stmtInsert.run(
      entry.id,
      mode,
      entry.name,
      entry.score,
      entry.fruitsSliced,
      entry.maxCombo,
      opts?.ipHash ?? null,
      entry.createdAt,
    );

    const rankRow = this.stmtRank.get(
      mode,
      entry.score,
      entry.score,
      entry.maxCombo,
      entry.score,
      entry.maxCombo,
      entry.fruitsSliced,
      entry.score,
      entry.maxCombo,
      entry.fruitsSliced,
      entry.createdAt,
    ) as { ahead: number } | undefined;

    const top = this.list(50, mode);
    return {
      ok: true,
      data: {
        entry,
        rank: Number(rankRow?.ahead ?? 0) + 1,
        entries: top.entries,
        totalCount: top.totalCount,
      },
    };
  }

  healthCheck(): boolean {
    try {
      const row = this.stmtHealth.get() as { ok: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  backup(destPath: string): void {
    vacuumBackup(this.db, destPath);
  }

  close(): void {
    closeDatabase(this.db);
  }
}
