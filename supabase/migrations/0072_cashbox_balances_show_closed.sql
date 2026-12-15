-- 0072 — a closed cashbox still holds money, so it must still be on the balances screen.
--
-- admin_cashbox_balances() filtered cashboxes on active = true, so «الخزينة الرئيسية» — which belongs to
-- the closed main branch and still carries 207,000 EGP of movements — never appeared anywhere. The
-- screen showed a balance sheet that quietly left money out.
--
-- The function now returns every cashbox of the company with its own active flag and its branch's active
-- flag, and the screen tags a closed one «مغلق» and keeps it read-only (it is still never offered in the
-- expense form, which lists active cashboxes only).

drop function if exists public.admin_cashbox_balances();

create function public.admin_cashbox_balances()
returns table(cashbox_id uuid, cashbox_name text, branch_name text, balance_minor bigint,
              movements bigint, last_movement timestamp with time zone,
              cashbox_active boolean, branch_active boolean)
language plpgsql
stable
set search_path to 'public'
as $function$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if r = 'branch_manager' then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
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
