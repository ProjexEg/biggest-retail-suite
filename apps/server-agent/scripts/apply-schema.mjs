// Brings a database up to the app's schema with the server program's own migration runner.
// Used by the local-copy checks: the "cloud" database in the test gets the same 46 migrations the real
// Supabase project gets, and then the replica triggers are switched on there.
import { Pool } from 'pg';
import { applyLocalSchema } from '../dist/localschema.js';

const url = process.argv[2];
const withTriggers = process.argv.includes('--triggers');
if (!url) { console.error('usage: node apply-schema.mjs <postgres-url> [--triggers]'); process.exit(2); }
const pool = new Pool({ connectionString: url, max: 2 });
try {
  const report = await applyLocalSchema(pool);
  console.log(JSON.stringify({ ok: report.ok, serverVersion: report.serverVersion, applied: report.applied.length, skipped: report.skipped.length, error: report.error }, null, 1));
  if (!report.ok) process.exit(1);
  if (withTriggers) {
    const { rows } = await pool.query('select public.replica_install_triggers() as added');
    console.log('replica triggers added:', rows[0].added);
    const { rows: count } = await pool.query("select count(*)::int as n from pg_trigger where tgname = 'replica_capture'");
    console.log('replica triggers now:', count[0].n);
  }
} finally { await pool.end(); }
