-- rollback for 0265: return_stock_transfer, guard_server_operator_profile and log_server_action go back to the plain
-- comparison.
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

do $$
declare f record; d text; n integer := 0;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public'
      and p.proname = any (array['return_stock_transfer','guard_server_operator_profile','log_server_action'])
  loop
    d := pg_get_functiondef(f.oid);
    if position('auth.uid() is not null and coalesce(public.current_app_role()::text' in d) > 0 then
      d := replace(d, 'auth.uid() is not null and coalesce(public.current_app_role()::text,'''') not in (',
                      'public.current_app_role() not in (');
      execute d; n := n + 1;
    end if;
  end loop;
  raise notice 'role guards removed: %', n;
end $$;

commit;
