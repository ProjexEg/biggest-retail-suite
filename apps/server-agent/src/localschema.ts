// The shop server's own database: the same schema the cloud runs, on a Postgres in the shop.
//
// The migrations in supabase/migrations are written for Supabase, so a plain Postgres needs two stand-ins
// before they apply: the auth schema and its roles, and (from Postgres 15) the security_invoker view option.
// Everything else applies unchanged - proven on Postgres 14.25, all 45 migrations, from an empty database.
//
// This module is additive: it creates a schema in a database it is pointed at and records what it applied.
// It never touches a database that already holds the app's tables without being asked, and it is only
// reachable when LOCAL_DATABASE_URL is configured.
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

const SHIM = `
create extension if not exists pgcrypto;
create extension if not exists "uuid-ossp";
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated') $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
create table if not exists auth.users(
  instance_id uuid, id uuid primary key default gen_random_uuid(), aud text, role text, email text unique,
  encrypted_password text, email_confirmed_at timestamptz, invited_at timestamptz,
  confirmation_token text, confirmation_sent_at timestamptz, recovery_token text, recovery_sent_at timestamptz,
  email_change_token_new text, email_change text, email_change_sent_at timestamptz, last_sign_in_at timestamptz,
  raw_app_meta_data jsonb default '{}'::jsonb, raw_user_meta_data jsonb default '{}'::jsonb, is_super_admin boolean,
  created_at timestamptz default now(), updated_at timestamptz default now(), phone text, phone_confirmed_at timestamptz,
  phone_change text, phone_change_token text, phone_change_sent_at timestamptz, confirmed_at timestamptz generated always as (least(email_confirmed_at, phone_confirmed_at)) stored,
  email_change_token_current text, email_change_confirm_status smallint default 0, banned_until timestamptz,
  reauthentication_token text, reauthentication_sent_at timestamptz, is_sso_user boolean default false, deleted_at timestamptz,
  is_anonymous boolean default false);
create table if not exists auth.identities(
  id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  identity_data jsonb, provider text, provider_id text, last_sign_in_at timestamptz,
  created_at timestamptz default now(), updated_at timestamptz default now(), email text);
`;

export type SchemaReport = {
  ok: boolean;
  serverVersion: string;
  applied: string[];
  skipped: string[];
  /** True when an existing database was written down as already migrated instead of replayed. */
  adopted?: boolean;
  error?: string;
};

/**
 * What a database must already hold before it may be written down as migrated.
 *
 * "Adopt" is for the one real case: a database restored from a dump, carrying the app's tables but none of the
 * migration record. Stamping the whole chain onto it without looking is how a database that was missing half the
 * schema - or carried a different app's tables with three matching names - ends up recorded as complete, and every
 * later migration then skips past the gap. So the shapes below are checked first, and a missing one stops it.
 */
const ADOPT_EXPECTED_TABLES = [
  'companies', 'branches', 'profiles', 'locations', 'models', 'variants', 'customers', 'sales', 'sale_lines',
  'stock_movements', 'change_log', 'sync_devices', 'outbox', 'audit_logs', 'cashboxes', 'settings_versions',
];
const ADOPT_EXPECTED_FUNCTIONS = ['current_company_id', 'write_change_log', 'ingest_outbox_batch', 'process_branch_outbox'];

function migrationsDirectory(): string {
  const candidates = [
    process.env.LOCAL_SCHEMA_DIR || '',
    path.join(process.cwd(), 'supabase', 'migrations'),
    path.join(process.cwd(), '..', '..', 'supabase', 'migrations'),
    path.join((process as unknown as { resourcesPath?: string }).resourcesPath || '', 'supabase', 'migrations'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try { if (fs.readdirSync(candidate).some((file) => file.endsWith('.sql'))) return candidate; } catch { /* next */ }
  }
  throw new Error('لم يتم العثور على مجلد الترحيلات (supabase/migrations).');
}

/**
 * Postgres 15 added the security_invoker view option. On 14 a view is created with the view owner's rights, so
 * every row of every table behind it is readable by anyone the view is granted to - the row-level policies are
 * not applied. Quietly deleting the option is how a database ends up believing it is protected when it is not,
 * so a 14 server stops here instead, with the version named. (The program ships PostgreSQL 17.)
 */
/**
 * Removes the statements that need pg_cron, on a server that does not carry it.
 *
 * A plain regex over the file text also reached inside a dollar-quoted block: 0162 wraps its `create extension`
 * in `do $$ ... execute 'create extension if not exists pg_cron'; ... $$`, and cutting that text left the file
 * with an unterminated quote, so the schema stopped at 0162 and a shop server without pg_cron never finished
 * setting itself up. Only statements at the top level are cut; anything inside $$ ... $$ or a quoted string is
 * left alone, which is what the guard around it was written for.
 */
export function stripCronStatements(sql: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    // A comment is copied whole: an apostrophe inside one (a word like "don't") would otherwise open a string the
    // scanner never closes, and every statement after it would be read as if it were inside that string.
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end + 1;
      out.push(sql.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      out.push(sql.slice(i, stop));
      i = stop;
      continue;
    }
    // dollar-quoted block: copy it whole
    if (ch === '$') {
      // A dollar quote is a run of dollars, or a $tag$. The run form is not decoration: 0211 opens its block with
      // `do $$$`, and reading that as `$$` plus a stray `$` put the scanner back inside the block it had just
      // copied, where it cut the guarded statement and left the file unterminated.
      const tag = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i));
      const run = /^\$\$+/.exec(sql.slice(i));
      const delim = run ? run[0] : tag ? tag[0] : '';
      if (delim) {
        const end = sql.indexOf(delim, i + delim.length);
        if (end === -1) { out.push(sql.slice(i)); break; }
        out.push(sql.slice(i, end + delim.length));
        i = end + delim.length;
        continue;
      }
    }
    // quoted string or identifier: copy it whole, doubled quotes included
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) { j += 2; continue; }
          break;
        }
        j += 1;
      }
      out.push(sql.slice(i, Math.min(j + 1, sql.length)));
      i = j + 1;
      continue;
    }
    // top level: cut a cron statement that starts here
    const rest = sql.slice(i);
    const cut = /^(\s*)(create\s+extension[^;]*pg_cron[^;]*;|select\s+cron\.(?:schedule|unschedule)\s*\([^;]*;)/i.exec(rest);
    if (cut) { out.push(cut[1]); i += cut[0].length; continue; }
    out.push(ch);
    i += 1;
  }
  return out.join('');
}

export function forServerVersion(sql: string, major: number): string {
  // A dollar quote written with three dollars (0211 opens its block with `do $$$`) is read as `$$` plus a stray
  // dollar, which leaves the block's body starting with a character plpgsql rejects. Normalising the run keeps the
  // file parseable and changes nothing else: a dollar quote's tag carries no meaning.
  sql = sql.replace(/\${3,}/g, '$$');
  if (major >= 15) return sql;
  if (/security_invoker/i.test(sql)) {
    throw new Error(`PG15_REQUIRED: هذا الملف بيستخدم security_invoker اللي محتاج PostgreSQL 15 أو أحدث، والسيرفر اللي متوصل بيه إصدار ${major}. ` +
      'شيل الخيار معناه إن الـview هيقرأ كل الصفوف بدون RLS، فالتطبيق مش هيكمل. رقّي قاعدة البيانات المحلية لـ15+ أو استخدم القاعدة اللي جوه البرنامج.');
  }
  return sql;
}

/** Which of the expected objects the database is missing. Empty means it is the app's schema. */
async function missingObjects(client: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }): Promise<string[]> {
  const tables = await client.query(
    `select name from unnest($1::text[]) as wanted(name)
      where not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = wanted.name)`,
    [ADOPT_EXPECTED_TABLES]);
  const functions = await client.query(
    `select name from unnest($1::text[]) as wanted(name)
      where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'public' and p.proname = wanted.name)`,
    [ADOPT_EXPECTED_FUNCTIONS]);
  return [...tables.rows, ...functions.rows].map((row: any) => String(row.name));
}

export async function applyLocalSchema(pool: Pool, options: { adopt?: boolean } = {}): Promise<SchemaReport> {
  const client = await pool.connect();
  const applied: string[] = [];
  const skipped: string[] = [];
  let serverVersion = '';
  try {
    const version = await client.query('show server_version');
    serverVersion = version.rows[0].server_version;
    const major = Number(serverVersion.split('.')[0]) || 14;
    await client.query(SHIM);
    await client.query(`create table if not exists public.local_schema_migrations(name text primary key, applied_at timestamptz not null default now())`);
    const done = new Set((await client.query('select name from public.local_schema_migrations')).rows.map((row) => row.name as string));
    const dir = migrationsDirectory();
    const files = fs.readdirSync(dir).filter((file) => /^\d+.*\.sql$/.test(file)).sort();
    // A database that already carries the app's tables but no record of the migrations (one restored from a
    // dump, for instance) is adopted rather than replayed - but only when it is asked for and only after the
    // objects the chain would have created are actually there. Stamping without looking records a database as
    // complete when it may be missing half of the schema, and every later migration then skips past the gap.
    if (!done.size) {
      const existing = await client.query(`select count(*)::int as n from information_schema.tables where table_schema='public' and table_name in ('companies','sales','sync_devices')`);
      if (existing.rows[0].n === 3) {
        if (options.adopt !== true) {
          return { ok: false, serverVersion, applied: [], skipped: files, adopted: false,
            error: 'SCHEMA_NOT_RECORDED: القاعدة فيها جداول النظام لكن مفيش سجل بالترحيلات اللي اتطبقت. مفيش حاجة هتتغيّر من غير موافقة صريحة: أعد الطلب و«adopt» مفعّل، وبعدها هيتحقق من شكل القاعدة قبل ما تتسجّل.' };
        }
        const missing = await missingObjects(client);
        if (missing.length) {
          return { ok: false, serverVersion, applied: [], skipped: files, adopted: false,
            error: `SCHEMA_ADOPT_REFUSED: القاعدة ناقصة ${missing.length} كائن (${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '…' : ''}). مش هتتسجّل كأنها مكتملة؛ استورد نسخة كاملة أو طبّق الترحيلات على قاعدة فاضية.` };
        }
        await client.query('begin');
        for (const file of files) await client.query('insert into public.local_schema_migrations(name) values($1) on conflict do nothing', [file]);
        await client.query('commit');
        return { ok: true, serverVersion, applied: [], skipped: files, adopted: true };
      }
    }
    // pg_cron is not part of the PostgreSQL the shop server carries, and 0211 creates it and schedules with it
    // unguarded: on that server the file failed and the schema stopped at 0210, so the program never finished
    // setting itself up. The statements are lifted out when the server does not offer the extension; the check
    // function the file defines still exists, it simply has no scheduler to call it (0162 and 0204 guard themselves).
    let cronAvailable = true;
    try { cronAvailable = ((await client.query("select 1 from pg_available_extensions where name='pg_cron'")).rowCount ?? 0) > 0; } catch { cronAvailable = false; }
    for (const file of files) {
      if (done.has(file)) { skipped.push(file); continue; }
      let sql = forServerVersion(fs.readFileSync(path.join(dir, file), 'utf8'), major);
      if (!cronAvailable) {
        sql = stripCronStatements(sql);
      }
      // A value added to an enum cannot be used in the transaction that adds it, and a Supabase migration
      // that adds a role and then grants it is written to run statement by statement. Those statements run
      // first, on their own, so the rest of the file can use the value.
      let body = sql;
      for (const statement of sql.match(/alter\s+type\s+[^;]*?add\s+value[^;]*;/gi) || []) {
        await client.query(statement);
        body = body.replace(statement, '');
      }
      // One transaction per migration: a failure leaves the database at the last good file, not halfway.
      await client.query('begin');
      try {
        // Marks this database as the shop's mirror, so the replica triggers stay off here.
        await client.query(`select set_config('biggest.local_mirror', 'on', true)`);
        await client.query(body);
        await client.query('insert into public.local_schema_migrations(name) values($1) on conflict do nothing', [file]);
        await client.query('commit');
        applied.push(file);
      } catch (error) {
        await client.query('rollback');
        throw new Error(`${file}: ${(error as Error).message}`);
      }
    }
    // The shop now feeds its own tills: a new till bootstraps from here and every till pulls its changes from
    // here, so the branch change feed DOES have a consumer. It stays on for the tables a till mirrors, and off
    // for the rest, where it would only write rows nothing reads.
    await client.query(`
      do $$ declare t record; begin
        for t in select c.relname, g.tgname from pg_trigger g join pg_class c on c.oid = g.tgrelid
                  join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'public' and not g.tgisinternal and g.tgname like '%\_change\_log'
                   and c.relname not in ('models','variants','customers','branch_offline_quotas','suppliers','settings_versions','setting_definitions')
        loop
          execute format('alter table public.%I disable trigger %I', t.relname, t.tgname);
        end loop;
      end $$`).catch(() => undefined);
    return { ok: true, serverVersion, applied, skipped };
  } catch (error) {
    return { ok: false, serverVersion, applied, skipped, error: (error as Error).message };
  } finally {
    client.release();
  }
}

/** What the shop database holds right now, for the operator screen. */
export async function localDatabaseSummary(pool: Pool) {
  const counts = await pool.query(`
    select
      (select count(*) from public.branches) as branches,
      (select count(*) from public.sales) as sales,
      (select count(*) from public.variants) as variants,
      (select count(*) from public.sync_devices) as devices,
      (select count(*) from public.outbox where processed_at is null) as pending_events,
      (select count(*) from public.sync_conflicts) as conflicts`);
  const migrations = await pool.query('select count(*)::int as n from public.local_schema_migrations').catch(() => ({ rows: [{ n: 0 }] }));
  return { ...counts.rows[0], migrations: migrations.rows[0]?.n ?? 0 };
}
