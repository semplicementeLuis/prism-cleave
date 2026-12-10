import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  sql: string;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS leaderboard_entries (
        id TEXT PRIMARY KEY,
        mode TEXT NOT NULL DEFAULT 'classic' CHECK (mode IN ('classic', 'zen')),
        name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 18),
        score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 99999),
        fruits_sliced INTEGER NOT NULL DEFAULT 0 CHECK (fruits_sliced BETWEEN 0 AND 99999),
        max_combo INTEGER NOT NULL DEFAULT 0 CHECK (max_combo BETWEEN 0 AND 999),
        ip_hash TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
        ON leaderboard_entries (mode, score DESC, max_combo DESC, fruits_sliced DESC, created_at ASC);

      CREATE INDEX IF NOT EXISTS idx_leaderboard_created
        ON leaderboard_entries (created_at DESC);
    `,
  },
];

function applyMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedStmt = db.prepare('SELECT version FROM schema_migrations');
  const applied = new Set<number>(
    (appliedStmt.all() as Array<{ version: number }>).map((r) => r.version),
  );
  const recordStmt = db.prepare(
    'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
  );

  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      recordStmt.run(m.version, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA temp_store = MEMORY;');

  applyMigrations(db);
  return db;
}

export function vacuumBackup(db: DatabaseSync, destPath: string): void {
  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(destPath)) {
    fs.rmSync(destPath, { force: true });
  }
  const safePath = destPath.replaceAll("'", "''");
  db.exec(`VACUUM INTO '${safePath}'`);
}

export function closeDatabase(db: DatabaseSync): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore checkpoint errors if DB is read-only or closing
  }
  try {
    db.close();
  } catch {
    // ignore already closed
  }
}
