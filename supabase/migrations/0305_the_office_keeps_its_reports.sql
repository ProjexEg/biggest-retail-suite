-- 0305: the expense report and the cashbox balances belong to the office, not to the branch.
--
-- Ahmed's decision of 15 December: reports are not for branches, and accounts, treasuries and expenses are admin-only.
-- The two functions below disagreed with it. They let `branch` (and the retired `branch_manager` and `accountant`)
-- through and narrowed the answer to the caller's own branch, so a till could read its branch's expense report and
-- its cashbox balances. The guard is the whole of what changed: the office keeps the screens, the branch stops
-- reaching them, and `branch` loses `reports.view` with them.
--
-- Applied to production on 23 December 2026, after Ahmed's go-ahead.
-- Renumbered from 0301: two different changes carried that number, and 0301_a_trigger_function_answers_nobody
-- keeps it, because that is the one the release record already names.
CREATE OR REPLACE FUNCTION public.admin_expense_report(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(category text, total_minor bigint, entries bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch; f timestamptz; t timestamptz;
begin
  if c is null or r is null or r not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.admin_cashbox_balances()
 RETURNS TABLE(cashbox_id uuid, cashbox_name text, branch_name text, balance_minor bigint, movements bigint, last_movement timestamp with time zone, cashbox_active boolean, branch_active boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid;
begin
  if c is null or r is null or r not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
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
end $function$;

-- The permission that opened the report screens for a till, taken back from the branch role wherever it was granted.
update public.role_permissions
   set allowed = false, updated_at = now()
 where role = 'branch' and permission = 'reports.view' and allowed;
