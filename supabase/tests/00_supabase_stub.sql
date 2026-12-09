-- Minimal stand-in for the Supabase platform objects that the migrations rely on.
-- Used ONLY by scripts/test-db.mjs against a throw-away local PostgreSQL. Never run on Supabase.
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create extension if not exists pgcrypto;
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create or replace function auth.uid() returns uuid language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                     nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb) ->> 'sub', ''))::uuid $$;
create or replace function auth.role() returns text language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
create or replace function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  identity_data jsonb not null default '{}'::jsonb,
  provider text not null,
  provider_id text not null,
  created_at timestamptz default now()
);
alter table auth.identities
  add column if not exists last_sign_in_at timestamptz,
  add column if not exists updated_at timestamptz default now();
alter table auth.users
  add column if not exists instance_id uuid,
  add column if not exists aud text,
  add column if not exists role text,
  add column if not exists encrypted_password text,
  add column if not exists email_confirmed_at timestamptz,
  add column if not exists raw_app_meta_data jsonb default '{}'::jsonb,
  add column if not exists updated_at timestamptz default now();

alter table auth.users
  add column if not exists confirmation_token text default '',
  add column if not exists recovery_token text default '',
  add column if not exists email_change_token_new text default '',
  add column if not exists email_change_token_current text default '',
  add column if not exists phone_change text default '',
  add column if not exists phone_change_token text default '',
  add column if not exists reauthentication_token text default '',
  add column if not exists email_change text default '';
