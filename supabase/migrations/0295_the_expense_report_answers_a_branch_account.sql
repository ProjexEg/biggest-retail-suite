-- 0295: the expense report answers a branch account, and answers it its own branch.
--
-- 0293 was written from the function as it stood in 0030, whose role list still says 'branch_manager'. The stored role
-- value has been 'branch' since 0144/0145, and reports.view is granted to 'branch' by default (0145, re-seeded in
-- 0279) - so a branch account opens the reports screen, taps the expenses tab, and gets FORBIDDEN from a function that
-- names a role nobody holds. Ten profiles on this database are 'branch'; none is 'branch_manager'.
--
-- Widening the list alone would not have fixed it: the function was security invoker, and the expenses select policy
-- (0056) answers only super_admin, admin and accountant - so a branch account would have got an empty list instead of
-- an error, which reads as "no expenses this month". The function is security definer now and scopes a branch account
-- to its own branch itself, so the report answers with that branch's rows while a direct read of expenses stays closed
-- to it, exactly as 0056 decided. Both role values are accepted: the old one costs nothing.

create or replace function public.admin_expense_report(p_from date, p_to date, p_branch uuid default null)
returns table(category text, total_minor bigint, entries bigint)
language plpgsql stable security definer set search_path = public as $$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; f timestamptz; t timestamptz;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  -- A branch account answers for the branch it belongs to, whatever it asked for. A company-wide role keeps the choice.
  if r in ('branch','branch_manager') then
    b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid());
    if b is null then raise exception 'FORBIDDEN'; end if;
  elsif b is not null and not exists (select 1 from public.branches br where br.id = b and br.company_id = c) then
    raise exception 'INVALID_BRANCH';
  end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  return query
  select x.category, sum(x.amount_minor)::bigint, count(*)::bigint
    from public.expenses x
   where x.company_id = c and x.created_at >= f and x.created_at < t
     and x.voided_at is null and (b is null or x.branch_id = b)
   group by x.category order by 2 desc, 1;
end $$;

grant execute on function public.admin_expense_report(date, date, uuid) to authenticated;
