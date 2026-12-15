-- 0075 — a closed shift has to say what was expected in the till.
--
-- close_cash_shift computed the expected cash, used it to work out the variance and then threw it away:
-- only closed_at, actual_cash_minor and variance_minor were written. The shifts screen prints «المتوقع»
-- from expected_cash_minor, so every shift closed through the app would have shown «—» next to a
-- variance that came from a number nobody could see. All 136 shifts in the data have an expected value
-- only because the seed script wrote it.
--
-- The formula is unchanged — opening cash plus the cash payments taken on that device since the shift
-- opened — it is now stored, and the window ends when the shift closes rather than at the moment of the
-- calculation.

create or replace function public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and public.current_app_role() not in ('super_admin','admin','branch_manager')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select sh.opening_cash_minor + coalesce(sum(sp.amount_minor),0) into expected
    from public.sale_payments sp
    join public.sales s on s.id=sp.sale_id
   where s.branch_id=sh.branch_id and s.device_id=sh.device_id
     and s.occurred_at >= sh.opened_at and s.occurred_at <= closed_at_ts and sp.method='cash';
  expected := coalesce(expected, sh.opening_cash_minor);
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance
   where id=p_shift;
  return variance;
end $function$;
