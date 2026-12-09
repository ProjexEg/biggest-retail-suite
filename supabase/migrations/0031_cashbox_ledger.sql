-- 0031: read access + balances for the cashbox ledger (RLS keeps everything inside the caller's company).
grant select on public.cashboxes, public.cashbox_movements to authenticated;

-- Balance per cashbox. Amounts are stored positive and the movement kind decides the direction;
-- closing_adjustment keeps its own sign.
create or replace function public.admin_cashbox_balances()
returns table(cashbox_id uuid, cashbox_name text, branch_name text, balance_minor bigint, movements bigint, last_movement timestamptz)
language plpgsql stable security invoker set search_path = public as $$
declare c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid;
begin
  if c is null or r is null or r not in ('super_admin','admin','accountant','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if r = 'branch_manager' then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  return query
  select cb.id, cb.name, br.name,
         coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor
                                   when 'closing_adjustment' then m.amount_minor else -m.amount_minor end), 0)::bigint,
         count(m.id)::bigint, max(m.created_at)
    from public.cashboxes cb
    left join public.branches br on br.id = cb.branch_id
    left join public.cashbox_movements m on m.cashbox_id = cb.id
   where cb.company_id = c and cb.active and (b is null or cb.branch_id = b)
   group by cb.id, cb.name, br.name
   order by 2;
end $$;
revoke all on function public.admin_cashbox_balances() from public, anon;
grant execute on function public.admin_cashbox_balances() to authenticated;

notify pgrst, 'reload schema';
