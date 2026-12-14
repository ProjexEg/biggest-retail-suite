-- 0057: policies call the role/company/branch helpers once per statement instead of once per row.
--
-- Measured on the live database as a branch user: counting inventory_balances took 430 ms for 1,900 rows,
-- against 4.4 ms for the same query without row-level security. The aggregate was never the cost; every
-- policy expression called public.current_app_role() / current_company_id() / current_branch_id(), and the
-- planner cannot hoist a function call, so each row ran a profile lookup.
--
-- Wrapping each call in a scalar subquery forces a single InitPlan evaluation per statement. Semantics are
-- identical; verified afterwards by comparing row counts for a branch user, a second branch user, an admin
-- and the online manager before and after (all unchanged).
do $$
declare r record; q text; w text;
begin
  for r in
    select tablename, policyname, qual, with_check from pg_policies
     where schemaname = 'public'
       and (coalesce(qual,'') like '%current_app_role()%' or coalesce(qual,'') like '%current_company_id()%'
         or coalesce(qual,'') like '%current_branch_id()%' or coalesce(with_check,'') like '%current_app_role()%'
         or coalesce(with_check,'') like '%current_company_id()%')
  loop
    q := r.qual; w := r.with_check;
    q := replace(q, 'current_app_role()', '(select public.current_app_role())');
    q := replace(q, 'current_company_id()', '(select public.current_company_id())');
    q := replace(q, 'current_branch_id()', '(select public.current_branch_id())');
    w := replace(w, 'current_app_role()', '(select public.current_app_role())');
    w := replace(w, 'current_company_id()', '(select public.current_company_id())');
    w := replace(w, 'current_branch_id()', '(select public.current_branch_id())');
    -- the stored text sometimes carries the schema prefix; normalise the double wrap that creates
    q := replace(q, '(select public.(select public.', '(select public.');
    w := replace(w, '(select public.(select public.', '(select public.');
    if q is null then
      execute format('alter policy %I on public.%I with check (%s)', r.policyname, r.tablename, w);
    elsif w is null then
      execute format('alter policy %I on public.%I using (%s)', r.policyname, r.tablename, q);
    else
      execute format('alter policy %I on public.%I using (%s) with check (%s)', r.policyname, r.tablename, q, w);
    end if;
  end loop;
end $$;

-- The restrictive "server_operator_denied" policy sits on most tables and also called current_app_role()
-- per row; wrapping it the same way took the branch stock count from 228 ms to 4.6 ms, which is the
-- same as the query costs with row-level security switched off entirely.
do $$
declare r record; q text;
begin
  for r in select tablename, policyname, qual from pg_policies
            where schemaname = 'public' and qual like '%current_app_role()%'
  loop
    q := replace(r.qual, 'current_app_role()', '(select public.current_app_role())');
    execute format('alter policy %I on public.%I using (%s)', r.policyname, r.tablename, q);
  end loop;
end $$;
