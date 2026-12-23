#!/usr/bin/env node
// Put a backup back and prove it is the same database.
//
// A restore that finishes is not a restore that worked: pg_restore happily writes half a database and reports the
// rest as warnings. So this runs with --exit-on-error, then counts the books (invoices, returns, shifts, movements,
// customers, staff) and compares them with the counts the backup recorded when it was taken. Any difference is a
// failure, and the table is printed so the difference is visible rather than inferred.
//
//   TARGET_DATABASE_URL=postgresql://... node scripts/backup/restore.mjs --dump /path/2026-12-22.dump --manifest /path/2026-12-22.json
//
// The target has to be empty. This refuses a database that already holds the app's tables, because pg_restore into a
// used database is how a "test restore" quietly becomes an outage.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const DUMP = option('dump');
const MANIFEST = option('manifest');
const TARGET = option('target') || process.env.TARGET_DATABASE_URL || '';
const PG_RESTORE = process.env.PG_RESTORE || 'pg_restore';
const PSQL = process.env.PSQL || 'psql';

const COUNTED = ['sales', 'returns', 'cash_shifts', 'stock_movements', 'customers', 'profiles'];

function query(url, sql) {
  return execFileSync(PSQL, [url, '-At', '-F', '|', '-c', sql], { encoding: 'utf8' }).trim();
}

function counts(url) {
  const sql = COUNTED.map((table) => `select '${table}', count(*) from public.${table}`).join(' union all ');
  return Object.fromEntries(query(url, sql).split('\n').filter(Boolean).map((line) => {
    const [table, value] = line.split('|');
    return [table, Number(value)];
  }));
}

function main() {
  if (!DUMP) throw new Error('--dump is required');
  if (!TARGET) throw new Error('TARGET_DATABASE_URL (or --target) is required');
  const existing = Number(query(TARGET, `select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')`));
  if (existing > 0) throw new Error(`the target already holds ${existing} table(s): a restore needs an empty database`);

  console.log(`[restore] ${DUMP} -> ${TARGET.replace(/:[^:@/]+@/, ':***@')}`);
  execFileSync(PG_RESTORE, ['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', TARGET, DUMP], { stdio: ['ignore', 'inherit', 'inherit'] });

  const restored = counts(TARGET);
  const expected = MANIFEST ? JSON.parse(readFileSync(MANIFEST, 'utf8')).counts : null;
  console.log('[restore] table                 backup      restored');
  let failed = 0;
  for (const table of COUNTED) {
    const want = expected ? expected[table] : null;
    const got = restored[table];
    const same = want === null ? null : want === got;
    if (same === false) failed += 1;
    console.log(`[restore] ${table.padEnd(20)} ${String(want ?? '-').padStart(10)}  ${String(got).padStart(10)}  ${same === null ? '' : same ? 'ok' : 'DIFFERENT'}`);
  }
  if (failed) throw new Error(`${failed} table(s) do not match the backup's own counts`);
  console.log(expected ? '[restore] every counted table matches the backup' : '[restore] restored (no manifest given: counts printed, nothing compared)');
}

try { main(); } catch (error) { console.error(`[restore] FAILED: ${error.message}`); process.exit(1); }
