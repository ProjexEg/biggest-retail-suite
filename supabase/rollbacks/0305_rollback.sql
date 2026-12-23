-- Rollback for 0305: the two function bodies go back to the versions production ran before the migration
-- (the guard that also admitted `accountant`, `branch` and `branch_manager`), and the branch role's
-- reports.view comes back on with the timestamp it had.

CREATE OR REPLACE FUNCTION public.admin_expense_report(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(category text, total_minor bigint, entries bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.admin_cashbox_balances()
 RETURNS TABLE(cashbox_id uuid, cashbox_name text, branch_name text, balance_minor bigint, movements bigint, last_movement timestamp with time zone, cashbox_active boolean, branch_active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if r in ('branch','branch_manager') then
    b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid());
    if b is null then raise exception 'FORBIDDEN'; end if;
  end if;
  return query
  select cb.id, cb.name, br.name,
         coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor
                                   when 'closing_adjustment' then m.amount_minor else -m.amount_minor end), 0)::bigint,
         count(m.id)::bigint, max(m.created_at),
         cb.active, coalesce(br.active, false)
    from public.cashboxes cb
    left join public.branches br on br.id = cb.branch_id
    left join public.cashbox_movements m on m.cashbox_id = cb.id
   where cb.company_id = c and (b is null or cb.branch_id = b)
   group by cb.id, cb.name, br.name, cb.active, br.active
   order by cb.active desc, 2;
end $function$
;

update public.role_permissions
   set allowed = true, updated_at = '2026-12-09 06:36:08.243147+00'
 where role = 'branch' and permission = 'reports.view';
