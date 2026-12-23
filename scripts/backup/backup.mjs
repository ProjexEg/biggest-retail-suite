#!/usr/bin/env node
// One backup of the production database: dump it, name it by the Cairo date, say what is inside it, put it in R2.
//
// The database has no other copy. Supabase Free keeps none, and the last hand-made dump was lost, so this script is
// the whole safety net: it writes the file, records the counts of the three tables that would tell anyone whether a
// restore is real (invoices, returns, shifts), and uploads the file, its checksum and that record together. The
// restore script reads the record back and refuses a restore that does not match it.
//
//   DATABASE_URL=postgresql://... R2_ENDPOINT=... R2_BUCKET=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
//     node scripts/backup/backup.mjs
//
// Without R2 settings but with BACKUP_DIR set, the files are written to that directory instead: the local run that
// proves the cycle without touching the cloud.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { putObject, r2FromEnv } from './s3.mjs';

const PREFIX = (process.env.BACKUP_PREFIX || 'backups/biggest').replace(/\/+$/, '');
const DATABASE_URL = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '';
const PG_DUMP = process.env.PG_DUMP || 'pg_dump';
const PSQL = process.env.PSQL || 'psql';
const OUT_DIR = process.env.OUT_DIR || '.backup-work';

/** The counts a restore has to reproduce. The first three are the shop's own books. */
const COUNTED = ['sales', 'returns', 'cash_shifts', 'stock_movements', 'customers', 'profiles'];

function cairoDate(now = new Date()) {
  // The company works in Cairo. A backup taken at 00:30 Cairo belongs to that day, not to yesterday in UTC.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function counts(url) {
  const sql = COUNTED.map((table) => `select '${table}', count(*) from public.${table}`).join(' union all ');
  const out = execFileSync(PSQL, [url, '-At', '-F', '|', '-c', sql], { encoding: 'utf8' });
  return Object.fromEntries(out.trim().split('\n').filter(Boolean).map((line) => {
    const [table, value] = line.split('|');
    return [table, Number(value)];
  }));
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL (or SUPABASE_DB_URL) is required');
  const date = process.env.BACKUP_DATE || cairoDate();
  mkdirSync(OUT_DIR, { recursive: true });
  const dumpPath = join(OUT_DIR, `${date}.dump`);

  console.log(`[backup] dumping ${DATABASE_URL.replace(/:[^:@/]+@/, ':***@')} -> ${dumpPath}`);
  execFileSync(PG_DUMP, [
    DATABASE_URL,
    '--format=custom', '--compress=9', '--no-owner', '--no-privileges',
    '--file', dumpPath,
  ], { stdio: ['ignore', 'inherit', 'inherit'] });

  const bytes = statSync(dumpPath).size;
  const sha256 = createHash('sha256').update(readFileSync(dumpPath)).digest('hex');
  const manifest = {
    date,
    file: `${date}.dump`,
    bytes,
    sha256,
    counts: counts(DATABASE_URL),
    pgDumpVersion: execFileSync(PG_DUMP, ['--version'], { encoding: 'utf8' }).trim(),
    createdAt: new Date().toISOString(),
  };
  const manifestPath = join(OUT_DIR, `${date}.json`);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const r2Settings = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].every((name) => process.env[name]);
  if (r2Settings) {
    const cfg = r2FromEnv();
    const put = await putObject(cfg, `${PREFIX}/${manifest.file}`, readFileSync(dumpPath), 'application/octet-stream');
    await putObject(cfg, `${PREFIX}/${date}.json`, Buffer.from(JSON.stringify(manifest, null, 2) + '\n'), 'application/json');
    await putObject(cfg, `${PREFIX}/${date}.sha256`, Buffer.from(`${sha256}  ${manifest.file}\n`), 'text/plain');
    await putObject(cfg, `${PREFIX}/latest.json`, Buffer.from(JSON.stringify({ date, file: manifest.file, bytes, sha256 }, null, 2) + '\n'), 'application/json');
    console.log(`[backup] uploaded s3://${cfg.bucket}/${put.key} (${bytes} bytes, sha256 ${sha256.slice(0, 16)}…)`);
  } else if (process.env.BACKUP_DIR) {
    mkdirSync(process.env.BACKUP_DIR, { recursive: true });
    for (const file of [dumpPath, manifestPath]) copyFileSync(file, join(process.env.BACKUP_DIR, file.split('/').pop()));
    writeFileSync(join(process.env.BACKUP_DIR, `${date}.sha256`), `${sha256}  ${manifest.file}\n`);
    console.log(`[backup] written to ${process.env.BACKUP_DIR}/${date}.dump (${bytes} bytes, sha256 ${sha256.slice(0, 16)}…)`);
  } else {
    throw new Error('no destination: set the R2_* settings, or BACKUP_DIR for a local run');
  }
  console.log(`[backup] ${JSON.stringify(manifest.counts)}`);
}

main().catch((error) => { console.error(`[backup] FAILED: ${error.message}`); process.exit(1); });
