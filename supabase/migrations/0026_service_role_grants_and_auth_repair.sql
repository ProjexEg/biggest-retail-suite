-- 0026: (1) make sure the API's service role can use every public table/function/sequence, even on projects where the
-- public schema was dropped and re-created (that wipes Supabase's default privileges and shows up as
-- "permission denied for table ..." in the API); (2) repair auth.users rows that were inserted by SQL with NULL token
-- columns, which makes GoTrue answer /auth/v1/token with HTTP 500 ("Database error querying schema").
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant all on functions to service_role;

do $$
declare col text;
begin
  if to_regclass('auth.users') is null then return; end if;
  foreach col in array array['confirmation_token','recovery_token','email_change_token_new','email_change','email_change_token_current','phone_change','phone_change_token','reauthentication_token'] loop
    if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = col) then
      execute format('update auth.users set %1$I = '''' where %1$I is null', col);
    end if;
  end loop;
end $$;
