-- ⚠️ DESTRUCTIVE — for a TEST Supabase project only. Deletes EVERY table, function and row in the "public" schema
-- and the sample login users, then restores Supabase's default privileges so the API (service_role) works.
-- Never run this on a project that holds real data. Afterwards run, in this order:
--   1) supabase/dist/all-migrations.sql   (pnpm db:bundle creates it)   2) supabase/seed/demo.sql   (optional sample data)
drop schema if exists public cascade;
create schema public;
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on schema public to postgres, service_role;
alter default privileges in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to postgres, anon, authenticated, service_role;
delete from auth.users where email like 'demo.%@biggest.test';
