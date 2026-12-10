#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data');
const dbPath = path.join(dataDir, 'prism-cleave.db');
const backupDir = path.join(dataDir, 'backups');
const KEEP_LAST = 7;

if (!fs.existsSync(dbPath)) {
  console.error(`[backup] Database not found at ${dbPath}`);
  process.exit(1);
}

fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

const now = new Date();
const stamp = [
  now.getUTCFullYear(),
  String(now.getUTCMonth() + 1).padStart(2, '0'),
  String(now.getUTCDate()).padStart(2, '0'),
  '-',
  String(now.getUTCHours()).padStart(2, '0'),
  String(now.getUTCMinutes()).padStart(2, '0'),
  String(now.getUTCSeconds()).padStart(2, '0'),
].join('');
const destPath = path.join(backupDir, `prism-cleave-${stamp}.db`);

const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  db.exec('PRAGMA busy_timeout = 5000;');
  const safeDest = destPath.replaceAll("'", "''");
  db.exec(`VACUUM INTO '${safeDest}'`);
  console.log(`[backup] Created hot backup: ${destPath}`);
} finally {
  db.close();
}

const backups = fs
  .readdirSync(backupDir)
  .filter((f) => /^prism-cleave-\d{8}-\d{6}\.db$/.test(f))
  .sort();

if (backups.length > KEEP_LAST) {
  const toDelete = backups.slice(0, backups.length - KEEP_LAST);
  for (const f of toDelete) {
    fs.rmSync(path.join(backupDir, f), { force: true });
    console.log(`[backup] Removed old backup: ${f}`);
  }
}
