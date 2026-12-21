-- Rollback for 0293: the expense report counts a voided expense again, as 0030 left it.
--
-- The role list is not 0030's: it says 'branch_manager', a value nobody has held since 0145, and this database's ten
-- branch accounts are 'branch'. Reverting to it would refuse every branch account on a screen reports.view already
-- lets them open, so both values are named here and a branch account keeps its own-branch scope.

create or replace function public.admin_expense_report(p_from date, p_to date, p_branch uuid default null)
returns table(category text, total_minor bigint, entries bigint)
language plpgsql stable security invoker set search_path = public as $$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; f timestamptz; t timestamptz;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  if r in ('branch','branch_manager') then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  return query
  select x.category, sum(x.amount_minor)::bigint, count(*)::bigint
    from public.expenses x
   where x.company_id = c and x.created_at >= f and x.created_at < t and (b is null or x.branch_id = b)
   group by x.category order by 2 desc, 1;
end $$;
