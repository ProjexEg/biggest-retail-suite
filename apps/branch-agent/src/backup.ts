import cron from 'node-cron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, databasePath } from './db.js';

export function startLocalBackup() {
  const backupDir = process.env.BRANCH_BACKUP_DIR;
  if (!backupDir) {
    console.warn('[backup] BRANCH_BACKUP_DIR is not configured; secondary-disk backups are disabled');
    return;
  }
  fs.mkdirSync(backupDir, { recursive: true });
  const run = async () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const temporary = path.join(backupDir, `.branch-${stamp}.sqlite.tmp`);
    try {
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
      const name = `branch-${new Date().toISOString().slice(0, 10)}-${stamp.slice(-8)}${extension}`;
      const target = path.join(backupDir, name);
      const pending = `${target}.partial`;
      fs.writeFileSync(pending, output, { flag: 'wx' });
      fs.renameSync(pending, target);
      const files = fs.readdirSync(backupDir).filter((file) => file.startsWith('branch-') && /\.sqlite(?:\.enc)?$/.test(file)).sort().reverse();
      for (const file of files.slice(7)) fs.rmSync(path.join(backupDir, file), { force: true });
      console.log('[backup] consistent local SQLite snapshot saved', target, 'source:', databasePath);
    } catch (error) {
      console.error('[backup failed]', (error as Error).message);
      fs.rmSync(temporary, { force: true });
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  };
  cron.schedule('30 1 * * *', () => { void run(); });
  // Create a recovery point at startup rather than waiting for the next cron cycle.
  void run();
}
