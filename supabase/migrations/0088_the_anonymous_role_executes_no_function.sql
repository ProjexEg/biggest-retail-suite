-- The storefront never touches the database directly. Its pages call the API worker (/v1/store/catalog,
-- /v1/storefront/public, /v1/store/orders, /v1/store/order-status) and the app makes no PostgREST function call
-- at all, so the anonymous role needs EXECUTE on nothing. Every routine already refused an anonymous caller
-- inside its own body, but a grant that is not needed is a surface that should not have to keep refusing.
--
-- Postgres grants EXECUTE to PUBLIC on every function by default, which is where the anonymous role's access came
-- from, so revoking from anon alone would have changed nothing. This revokes from PUBLIC and from anon, then hands
-- EXECUTE back to exactly the roles that held it before (service_role for the worker, authenticated for the admin),
-- so no signed-in behaviour changes. Future functions inherit the tighter rule through the default privileges.

do $$
declare f record;
begin
  for f in select p.oid::regprocedure pr,
                  has_function_privilege('service_role', p.oid, 'EXECUTE') s,
                  has_function_privilege('authenticated', p.oid, 'EXECUTE') a
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public', f.pr);
    execute format('revoke all on function %s from anon', f.pr);
    if f.s then execute format('grant execute on function %s to service_role', f.pr); end if;
    if f.a then execute format('grant execute on function %s to authenticated', f.pr); end if;
  end loop;
end $$;

alter default privileges in schema public revoke execute on functions from public;
