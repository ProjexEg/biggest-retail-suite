import cron from 'node-cron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, databasePath } from './db.js';

// Recovery points for a branch that may spend a day without internet.
//
// Two things are saved next to the database on the backup disk, and both matter:
//   - a consistent copy of the SQLite file, so a dead PC can be restored to the last few minutes;
//   - the events that have not reached the cloud yet, as plain JSON, so the day's sales can still be
//     recovered even if the database file itself is lost or damaged.
// The snapshot is taken at startup, once a day at 01:30, and after every BRANCH_BACKUP_EVERY_SALES
// sales (25 by default), because the last minutes of a busy day are exactly what a crash would eat.

let snapshotRunning = false;
let salesSinceSnapshot = 0;

function backupDir(): string | null {
  return process.env.BRANCH_BACKUP_DIR || null;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** The events still waiting for the cloud, written beside the snapshot so they can be recovered by hand. */
export function exportPendingOutbox(dir: string): string | null {
  try {
    const rows = db.prepare("select id,event_type,payload,created_at,status,attempts,last_error from outbox where status in ('pending','failed','blocked') order by created_at").all();
    if (!rows.length) return null;
    const file = path.join(dir, `outbox-${stamp()}.json`);
    fs.writeFileSync(file, JSON.stringify({ exportedAt: new Date().toISOString(), database: databasePath, events: rows }, null, 2));
    console.log(`[backup] ${rows.length} events not yet in the cloud written to ${file}`);
    return file;
  } catch (error) {
    console.error('[backup] could not write the pending events', (error as Error).message);
    return null;
  }
}

export async function snapshotNow(reason: string): Promise<string | null> {
  const dir = backupDir();
  if (!dir) return null;
  if (snapshotRunning) return null;
  snapshotRunning = true;
  const at = stamp();
  const temporary = path.join(dir, `.branch-${at}.sqlite.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    await db.backup(temporary);
    const data = fs.readFileSync(temporary);
    const keyText = process.env.BRANCH_BACKUP_ENCRYPTION_KEY;
    let output: Buffer;
    let extension: string;
    if (keyText) {
      const key = crypto.createHash('sha256').update(keyText).digest();
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
      output = Buffer.concat([Buffer.from('BRS1'), iv, cipher.getAuthTag(), encrypted]);
      extension = '.sqlite.enc';
    } else {
      output = data;
      extension = '.sqlite';
      console.warn('[backup] local database snapshots are not encrypted; set BRANCH_BACKUP_ENCRYPTION_KEY');
    }
    const target = path.join(dir, `branch-${new Date().toISOString().slice(0, 10)}-${at.slice(-8)}${extension}`);
    const pending = `${target}.partial`;
    fs.writeFileSync(pending, output, { flag: 'wx' });
    fs.renameSync(pending, target);
    pruneOldRecoveryPoints(dir);
    salesSinceSnapshot = 0;
    console.log(`[backup] snapshot (${reason}) saved`, target, 'source:', databasePath);
    exportPendingOutbox(dir);
    return target;
  } catch (error) {
    console.error('[backup failed]', (error as Error).message);
    return null;
  } finally {
    fs.rmSync(temporary, { force: true });
    snapshotRunning = false;
  }
}

/**
 * Recovery points are kept by age, not by count: a branch that is offline for a month must still be able
 * to rebuild a day from three weeks ago. BRANCH_BACKUP_KEEP_DAYS (30 by default) sets the window, and
 * the newest three are always kept so a broken clock cannot wipe every copy.
 */
export function pruneOldRecoveryPoints(dir: string) {
  const keepDays = Math.max(1, Number(process.env.BRANCH_BACKUP_KEEP_DAYS || 30));
  const cutoff = Date.now() - keepDays * 86_400_000;
  const files = fs.readdirSync(dir)
    .filter((file) => /^(branch-.*\.sqlite(?:\.enc)?|outbox-.*\.json)$/.test(file))
    .map((file) => ({ file, at: fs.statSync(path.join(dir, file)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  files.forEach((entry, index) => {
    if (index < 3) return;
    if (entry.at < cutoff) fs.rmSync(path.join(dir, entry.file), { force: true });
  });
}

/** Called after every sale: a busy day gets a recovery point without waiting for the nightly run. */
export function noteSaleForBackup() {
  if (!backupDir()) return;
  salesSinceSnapshot += 1;
  const every = Number(process.env.BRANCH_BACKUP_EVERY_SALES || 25);
  if (salesSinceSnapshot >= Math.max(1, every)) void snapshotNow(`${salesSinceSnapshot} sales`);
}

export function startLocalBackup() {
  const dir = backupDir();
  if (!dir) {
    console.warn('[backup] BRANCH_BACKUP_DIR is not configured; secondary-disk backups are disabled');
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  cron.schedule('30 1 * * *', () => { void snapshotNow('nightly'); });
  // A recovery point at startup rather than waiting for the next cron cycle.
  void snapshotNow('startup');
}
