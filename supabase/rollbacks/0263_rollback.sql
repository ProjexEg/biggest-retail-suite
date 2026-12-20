-- rollback for 0263: the four functions go back to the unguarded comparison (a signed-in account with no profile reads
-- as false and walks through the role-only guard).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

do $$
declare f record; d text; n integer := 0;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public'
      and p.proname = any (array['dispatch_stock_transfer','decide_attendance_leave','decide_attendance_dispute','generate_attendance_absences'])
  loop
    d := pg_get_functiondef(f.oid);
    if position('coalesce(public.current_app_role()::text' in d) > 0 then
      d := replace(d, 'coalesce(public.current_app_role()::text,'''') not in (', 'public.current_app_role() not in (');
      execute d; n := n + 1;
    end if;
  end loop;
  raise notice 'role guards removed: %', n;
end $$;

commit;
