// Building the shop's schema from the app's migrations.
//
// Two holes. On a Postgres older than 15 the security_invoker option was silently deleted from a view, which turns
// it into a view that reads every row and ignores the row-level policies - protection that looks present and is
// not. And a database carrying the app's tables with no migration record was stamped as fully migrated without
// looking at it, so a database missing half the schema was recorded as complete.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyLocalSchema, forServerVersion, stripCronStatements } from '../src/localschema.js';

test('a view that needs security_invoker is not silently downgraded', () => {
  const sql = 'create view public.inventory_balances with (security_invoker = true) as select 1;';
  assert.throws(() => forServerVersion(sql, 14), /PG15_REQUIRED/);
  assert.equal(forServerVersion(sql, 15), sql);
  assert.equal(forServerVersion(sql, 17), sql);
});

test('a migration with no such view still applies on an older server', () => {
  const sql = 'create table public.x(id uuid primary key);';
  assert.equal(forServerVersion(sql, 14), sql);
});

class FakeClient {
  readonly statements: string[] = [];
  constructor(private readonly options: { version: string; existingTables: number; missingTables?: string[]; missingFunctions?: string[] }) {}
  async query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    this.statements.push(text);
    if (/^show server_version$/.test(text)) return { rows: [{ server_version: this.options.version }] };
    if (/^select name from public\.local_schema_migrations$/.test(text)) return { rows: [] };
    if (/information_schema\.tables where table_schema='public' and table_name in \('companies','sales','sync_devices'\)/.test(text)) {
      return { rows: [{ n: this.options.existingTables }] };
    }
    if (/information_schema\.tables where table_schema = 'public' and table_name = wanted\.name/.test(text)) {
      return { rows: (this.options.missingTables || []).map((name) => ({ name })) };
    }
    if (/from pg_proc p join pg_namespace n/.test(text)) {
      return { rows: (this.options.missingFunctions || []).map((name) => ({ name })) };
    }
    if (/^insert into public\.local_schema_migrations/.test(text)) return { rows: [] };
    return { rows: [] };
  }
  release() { /* the pool hands the connection back */ }
}

function fakePool(client: FakeClient) {
  return { connect: async () => client } as any;
}

function migrationsFolder(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-migrations-'));
  fs.writeFileSync(path.join(dir, '0001_core.sql'), 'create table public.companies(id uuid primary key);\n');
  process.env.LOCAL_SCHEMA_DIR = dir;
  return dir;
}

test('a database with the app tables is not adopted unless adoption is asked for', async () => {
  const dir = migrationsFolder();
  const client = new FakeClient({ version: '17.5', existingTables: 3 });
  try {
    const report = await applyLocalSchema(fakePool(client), {});
    assert.equal(report.ok, false);
    assert.match(String(report.error), /^SCHEMA_NOT_RECORDED/);
    assert.equal(client.statements.some((statement) => /^insert into public\.local_schema_migrations/.test(statement)), false, 'nothing is stamped');
  } finally { delete process.env.LOCAL_SCHEMA_DIR; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('adoption refuses a database that is missing the objects the chain would have made', async () => {
  const dir = migrationsFolder();
  const client = new FakeClient({ version: '17.5', existingTables: 3, missingTables: ['cashboxes', 'settings_versions'], missingFunctions: ['process_branch_outbox'] });
  try {
    const report = await applyLocalSchema(fakePool(client), { adopt: true });
    assert.equal(report.ok, false);
    assert.match(String(report.error), /^SCHEMA_ADOPT_REFUSED/);
    assert.match(String(report.error), /cashboxes/);
    assert.equal(client.statements.some((statement) => /^insert into public\.local_schema_migrations/.test(statement)), false);
  } finally { delete process.env.LOCAL_SCHEMA_DIR; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('adoption of a complete database records the chain', async () => {
  const dir = migrationsFolder();
  const client = new FakeClient({ version: '17.5', existingTables: 3 });
  try {
    const report = await applyLocalSchema(fakePool(client), { adopt: true });
    assert.equal(report.ok, true);
    assert.equal(report.adopted, true);
    assert.equal(client.statements.filter((statement) => /^insert into public\.local_schema_migrations/.test(statement)).length, 1);
  } finally { delete process.env.LOCAL_SCHEMA_DIR; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an empty database is migrated normally', async () => {
  const dir = migrationsFolder();
  const client = new FakeClient({ version: '17.5', existingTables: 0 });
  try {
    const report = await applyLocalSchema(fakePool(client), {});
    assert.equal(report.ok, true, report.error);
    assert.deepEqual(report.applied, ['0001_core.sql']);
    assert.equal(report.adopted, undefined);
  } finally { delete process.env.LOCAL_SCHEMA_DIR; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the cron strip leaves a guarded block alone', () => {
  // 0211 opens its block with `do $$$` and closes it with `end $$`, and the block it opens contains the very
  // statement the strip looks for: `execute 'create extension if not exists pg_cron'`. Cutting that text left the
  // file with an unterminated quote, and a shop server whose PostgreSQL carries no pg_cron stopped at 0211 and
  // never finished setting itself up. Only top-level statements may be cut.
  const guarded = "do $$$\nbegin\n  execute 'create extension if not exists pg_cron';\nend $$;\n";
  const out = stripCronStatements(forServerVersion(guarded, 16));
  assert.match(out, /execute 'create extension/);
});

test('a top-level cron statement is still removed', () => {
  const sql = "create extension if not exists pg_cron;\ncreate table t(x int);\nselect cron.schedule('j','* * * * *','select 1');\n";
  const out = stripCronStatements(sql);
  assert.doesNotMatch(out, /create extension/i);
  assert.doesNotMatch(out, /cron\.schedule/i);
  assert.match(out, /create table t/);
});

test('an apostrophe in a comment does not swallow the rest of the file', () => {
  // A comment is copied whole. Read as a string it never closes, and every statement after it looks quoted - which
  // is how the same strip left 0162 with an unterminated quote.
  const sql = "-- don't strip this; it is only a comment\ndo $$ begin perform 1; end $$;\ncreate extension if not exists pg_cron;\n";
  const out = stripCronStatements(sql);
  assert.match(out, /don't strip this/);
  assert.match(out, /do \$\$ begin perform 1; end \$\$;/);
  assert.doesNotMatch(out, /create extension/i);
});
