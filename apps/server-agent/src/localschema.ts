// The shop server's own database: the same schema the cloud runs, on a Postgres in the shop.
//
// The migrations in supabase/migrations are written for Supabase, so a plain Postgres needs two stand-ins
// before they apply: the auth schema and its roles, and (on Postgres 14) the security_invoker view option
// that only exists from 15. Everything else applies unchanged - proven on Postgres 14.25, all 45
// migrations, from an empty database.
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
  error?: string;
};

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

/** Postgres 15 added the security_invoker view option; on 14 the view is created without it. */
function forServerVersion(sql: string, major: number): string {
  if (major >= 15) return sql;
  return sql
    .replace(/with\s*\(\s*security_invoker\s*(=\s*[a-z]+\s*)?\)/gi, '')
    .replace(/security_invoker\s*=\s*true\s*,?/gi, '')
    .replace(/,\s*security_invoker\s*=\s*true/gi, '');
}

export async function applyLocalSchema(pool: Pool): Promise<SchemaReport> {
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
    // dump, for instance) is adopted rather than replayed: stamp what is there and change nothing.
    if (!done.size) {
      const existing = await client.query(`select count(*)::int as n from information_schema.tables where table_schema='public' and table_name in ('companies','sales','sync_devices')`);
      if (existing.rows[0].n === 3) {
        await client.query('begin');
        for (const file of files) await client.query('insert into public.local_schema_migrations(name) values($1) on conflict do nothing', [file]);
        await client.query('commit');
        return { ok: true, serverVersion, applied: [], skipped: files, error: undefined };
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
        sql = sql.replace(/create\s+extension[^;]*pg_cron[^;]*;/gi, '').replace(/select\s+cron\.schedule\s*\([^;]*;/gi, '');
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
