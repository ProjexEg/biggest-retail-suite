-- The expected cash for a shift was opening + cash sales only. A shift that paid a refund or an expense in cash
-- therefore showed an expected figure too high by exactly those amounts, and the variance was wrong by the same
-- amount: the drawer looked short by money that had legitimately left it. Expected cash now subtracts the refunds and
-- expenses recorded against the branch's cashbox during the shift.
create or replace function public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
  cash_sales bigint; cash_out bigint;
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id
   where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and public.current_app_role() not in ('super_admin','admin','branch_manager')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor),0) into cash_sales
    from public.sale_payments sp
    join public.sales s on s.id=sp.sale_id
   where s.branch_id=sh.branch_id and s.device_id=sh.device_id
     and s.occurred_at >= sh.opened_at and s.occurred_at <= closed_at_ts and sp.method='cash';
  -- money that left the drawer during the shift: refunds and expenses recorded on the branch's cashboxes
  select coalesce(sum(m.amount_minor),0) into cash_out
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('refund','expense')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  expected := sh.opening_cash_minor + cash_sales - cash_out;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance
   where id=p_shift;
  return variance;
end $$;
