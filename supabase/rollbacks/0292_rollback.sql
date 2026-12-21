-- Rollback for 0292: the normal close stops recording who closed and stops writing an audit row.
-- The column stays: dropping it would throw away the closes already recorded in it.

create or replace function public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
returns bigint language plpgsql security definer set search_path = public as $function$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id
   where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','branch')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  expected := public.cash_shift_expected(p_shift, closed_at_ts);
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance
   where id=p_shift;
  return variance;
end $function$;
