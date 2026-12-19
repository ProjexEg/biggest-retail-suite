-- 0265: the deactivated-account guard reaches the last three functions that read the role.
--
-- 0263 restored 0222's guard on the four write paths that lost it. Three more read the role with the same unguarded
-- comparison and were never on 0222's list: return_stock_transfer (0260), guard_server_operator_profile and
-- log_server_action.
--
-- They are not the same shape as 0263's four, and that matters. A plain coalesce would refuse every call that has no
-- signed-in account - the service key, the server agent writing its own log over a direct connection, a migration, and
-- the test that creates a server-operator profile before any account exists. 0222 itself kept that door open where it
-- had to (profiles_privileges_stay_with_managers returns early when auth.uid() is null). So the rule written here is:
-- a signed-in account with no active profile is refused; a call with no account at all is left to its own key, as
-- before. Checked by running the whole database suite: the first attempt with a plain coalesce broke 64_sessions on the
-- server-operator fixture, which is exactly the case this shape exists for.
do $$
declare f record; d text; n integer := 0; missing text[] := '{}';
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public'
      and p.proname = any (array['return_stock_transfer','guard_server_operator_profile','log_server_action'])
  loop
    d := pg_get_functiondef(f.oid);
    if position('coalesce(public.current_app_role()::text' in d) = 0 and position('current_app_role()' in d) > 0 then
      d := replace(d, 'public.current_app_role()::text not in (',
                      'auth.uid() is not null and coalesce(public.current_app_role()::text,'''') not in (');
      d := replace(d, 'public.current_app_role() not in (',
                      'auth.uid() is not null and coalesce(public.current_app_role()::text,'''') not in (');
      if position('coalesce(public.current_app_role()::text' in d) = 0 then
        missing := missing || f.proname;
      else
        execute d;
        n := n + 1;
      end if;
    end if;
  end loop;
  if cardinality(missing) > 0 then
    raise exception 'ROLE_GUARD_NOT_APPLIED: %', array_to_string(missing, ', ');
  end if;
  raise notice 'role guards restored: %', n;
end $$;

do $$
declare bad text[];
begin
  select coalesce(array_agg(p.proname order by p.proname), '{}') into bad
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.proname = any (array['return_stock_transfer','guard_server_operator_profile','log_server_action'])
     and position('current_app_role()' in p.prosrc) > 0
     and position('coalesce(public.current_app_role()::text' in p.prosrc) = 0;
  if cardinality(bad) > 0 then
    raise exception 'ROLE_GUARD_MISSING_AFTER_MIGRATION: %', array_to_string(bad, ', ');
  end if;
end $$;
