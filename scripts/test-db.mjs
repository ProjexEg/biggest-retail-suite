#!/usr/bin/env node
// Runs every migration plus supabase/tests/*.sql against a THROW-AWAY PostgreSQL database.
// Usage: PGHOST=... PGPORT=... PGUSER=... node scripts/test-db.mjs
// Never point this at Supabase: the script creates and drops its own database.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbName = `suite_test_${Date.now()}`;
const admin = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'];
const psql = (args, input) => spawnSync('psql', args, { input, encoding: 'utf8', env: process.env });
const must = (result, label) => {
  if (result.status !== 0) { console.error(`✗ ${label}\n${result.stderr || result.stdout}`); cleanup(); process.exit(1); }
  return result;
};
function cleanup() { psql([...admin, '-c', `drop database if exists ${dbName}`]); }

must(psql([...admin, '-c', `create database ${dbName}`]), 'create database');
const run = (file) => must(psql(['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', dbName, '-f', file]), path.relative(root, file));

run(path.join(root, 'supabase/tests/00_supabase_stub.sql'));
const migrations = readdirSync(path.join(root, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort();
for (const file of migrations) run(path.join(root, 'supabase/migrations', file));
console.log(`✓ ${migrations.length} migrations applied`);

const tests = readdirSync(path.join(root, 'supabase/tests')).filter(f => /^\d+_.*\.test\.sql$/.test(f)).sort();
// One transaction for fixtures + helpers + every test; rolled back at the end.
const parts = ['begin;', readFileSync(path.join(root, 'supabase/tests/01_helpers.sql'), 'utf8'), readFileSync(path.join(root, 'supabase/tests/05_fixtures.sql'), 'utf8')];
for (const file of tests) parts.push(`\\echo == ${file}`, readFileSync(path.join(root, 'supabase/tests', file), 'utf8'));
parts.push('rollback;');
const result = psql(['-X', '-v', 'ON_ERROR_STOP=1', '-d', dbName], parts.join('\n'));
const out = `${result.stdout}\n${result.stderr}`;
const passed = (out.match(/NOTICE:\s+ok - /g) || []).length;
for (const line of out.split('\n')) if (/^== |ASSERTION FAILED|ERROR:|DETAIL:|CONTEXT:/.test(line)) console.log(line);
if (result.status === 0) {
  // BIGGEST is a single-company system: the sample data is loaded into that company as ordinary data and a second run is refused.
  const seed = psql(['-X', '-q', '-t', '-v', 'ON_ERROR_STOP=1', '-d', dbName, '-f', path.join(root, 'supabase/seed/demo.sql')]);
  if (seed.status !== 0) { console.error(`✗ sample data failed\n${seed.stderr}`); cleanup(); process.exit(1); }
  const check = psql(['-X', '-A', '-t', '-d', dbName], `select
    (select count(*) from public.companies) = 1
    and (select count(*) from public.models) >= 20
    and (select count(*) from public.sales) > 0
    and (select count(*) from public.online_orders where payment_status = 'paid') > 0
    and (select count(*) from public.inventory_balances where on_hand < 0) = 0
    and (select count(*) from public.attendance_events) > 100
    and (select count(*) from public.inventory_policy) = 1
    and (select count(*) from auth.users where email like 'demo.%' and (confirmation_token is null or recovery_token is null or email_change is null)) = 0;`);
  if (check.stdout.trim() !== 't') { console.error('✗ sample data consistency check failed'); cleanup(); process.exit(1); }
  // Re-running the seed must be refused cleanly (never duplicate rows).
  const counts = () => psql(['-X', '-A', '-t', '-d', dbName], `select (select count(*) from public.models) || ',' || (select count(*) from public.sales) || ',' || (select count(*) from public.profiles);`).stdout.trim();
  const before = counts();
  const again = psql(['-X', '-q', '-t', '-v', 'ON_ERROR_STOP=1', '-d', dbName, '-f', path.join(root, 'supabase/seed/demo.sql')]);
  if (again.status === 0 || !String(again.stderr).includes('SEED_ALREADY_LOADED') || before !== counts()) { console.error(`✗ demo seed re-run guard failed (${before} -> ${counts()})\n${again.stderr}`); cleanup(); process.exit(1); }
  // The API connects as service_role: it must be able to read what the storefront needs.
  const api = psql(['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', dbName], `set role service_role;
    select (select count(*) from public.storefront_settings) >= 0 and (select count(*) from public.branches) > 0 and (select count(*) from public.inventory_policy) = 1;`);
  if (api.status !== 0 || !api.stdout.includes('t')) { console.error(`✗ service_role cannot read storefront tables\n${api.stderr}`); cleanup(); process.exit(1); }
  console.log('✓ demo data loaded into the single company and re-run refused; service_role can read the storefront tables');
}
cleanup();
if (result.status !== 0) { console.error(`✗ database tests failed after ${passed} passing assertions`); process.exit(1); }
console.log(`✓ ${passed} database assertions passed`);
