#!/usr/bin/env node
/**
 * Proves a backup end to end: take one, find its history row, restore it into a scratch database, and compare row counts.
 *
 * A backup that has never been restored is not a backup. This runs the server's own endpoints - the same ones the panel
 * calls - so it proves the path the shop actually uses, not a parallel one.
 *
 *   PROOF_SOURCE_URL=postgresql://…/shop \
 *   PROOF_TARGET_URL=postgresql://…/restored \
 *   SERVER_URL=http://127.0.0.1:4399 SERVER_TOKEN=… \
 *   node scripts/proof-backup.mjs
 *
 * The target database must exist and must be empty of these tables; nothing here writes to the source.
 *
 * The default tables are the catalogue, the sales, their lines and the backup history - `models`, not `products`: the
 * catalogue table in this schema has always been `models`, and a default that named a table nobody has made the script
 * fail on its first count instead of proving anything. `test/proof-tables.test.ts` keeps the defaults real.
 */
import { execFileSync } from 'node:child_process';

const source = process.env.PROOF_SOURCE_URL;
const target = process.env.PROOF_TARGET_URL;
const serverUrl = (process.env.SERVER_URL || 'http://127.0.0.1:4399').replace(/\/$/, '');
const token = process.env.SERVER_TOKEN;
const TABLES = (process.env.PROOF_TABLES || 'models,sales,sale_lines,backup_runs').split(',').map((t) => t.trim()).filter(Boolean);

if (!source || !target || !token) {
  console.error('PROOF_SOURCE_URL, PROOF_TARGET_URL and SERVER_TOKEN are required.');
  process.exit(2);
}
const psql = (url, sql) => execFileSync('psql', [url, '-tAc', sql], { encoding: 'utf8' }).trim();
const counts = (url) => Object.fromEntries(TABLES.map((t) => [t, Number(psql(url, `select count(*) from ${t}`) || 0)]));
const call = async (path, body) => {
  const response = await fetch(`${serverUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-server-token': token },
    body: JSON.stringify(body ?? {}),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
};

const before = counts(source);
console.log('source rows before:', before);

const taken = await call('/admin/backup', { label: 'proof' });
const file = String(taken.file || taken.backup || '').split(/[\\/]/).pop();
if (!file) throw new Error(`the backup answered without a file name: ${JSON.stringify(taken).slice(0, 200)}`);
console.log('backup written:', file, taken.bytes ?? '');

// The history row the panel reads and the daily guard counts.
const history = psql(source, `select status || '|' || coalesce(backup_path,'') || '|' || coalesce(bytes,0) from public.backup_runs order by started_at desc limit 1`);
const [status, path, bytes] = history.split('|');
if (status !== 'success') throw new Error(`the newest backup_runs row says «${status}», not success`);
if (path !== file) throw new Error(`the history row names «${path}» but the backup wrote «${file}»`);
console.log('history row:', status, path, bytes, 'bytes');

const restored = await call('/admin/backup/restore', { file, targetUrl: target, confirm: 'RESTORE' });
console.log('restore:', JSON.stringify(restored).slice(0, 200));

const after = counts(target);
console.log('target rows after:', after);
const mismatched = TABLES.filter((table) => (before[table] ?? 0) !== (after[table] ?? 0));
if (mismatched.length) {
  console.error('MISMATCH on:', mismatched.map((t) => `${t} ${before[t]} -> ${after[t]}`).join(', '));
  process.exit(1);
}
console.log('PROOF PASSED: every table restored with the same number of rows.');
