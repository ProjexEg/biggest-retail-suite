-- Rollback for 0295: the function stays as 0295 leaves it.
--
-- Rolling back to 0293's body would refuse every 'branch' account again - ten of them on this database - on a screen
-- reports.view already lets them open. There is nothing here that needs undoing: 0295 changes no table, no column and
-- no grant, only which roles the report answers and how it scopes a branch. So the rollback re-states the same body
-- and a rollback of this migration can never put the lockout back.

create or replace function public.admin_expense_report(p_from date, p_to date, p_branch uuid default null)
returns table(category text, total_minor bigint, entries bigint)
language plpgsql stable security definer set search_path = public as $$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; f timestamptz; t timestamptz;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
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
