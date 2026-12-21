-- Rollback of 0285: the two close paths compute the drawer their own way again, the snapshot guard goes away,
-- and the shared function is dropped.

CREATE OR REPLACE FUNCTION public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
  cash_sales bigint; cash_out bigint; cash_in bigint;
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id
   where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','branch')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor),0) into cash_sales
    from public.sale_payments sp
    join public.sales s on s.id=sp.sale_id
   where s.branch_id=sh.branch_id
     and s.occurred_at >= sh.opened_at and s.occurred_at <= closed_at_ts and sp.method='cash';
  -- money that left the drawer during the shift: refunds and expenses recorded on the branch's cashboxes
  select coalesce(sum(m.amount_minor),0) into cash_out
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('refund','expense','transfer_out')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  -- Money that came INTO the drawer during the shift: a top-up from the safe, or cash income booked on the branch.
  select coalesce(sum(m.amount_minor),0) into cash_in
    from public.cashbox_movements m
    join public.cashboxes cb on cb.id=m.cashbox_id
   where cb.branch_id=sh.branch_id and m.kind in ('income','transfer_in')
     and m.created_at >= sh.opened_at and m.created_at <= closed_at_ts;
  expected := sh.opening_cash_minor + cash_sales + cash_in - cash_out;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance
   where id=p_shift;
  return variance;
end $function$
;

CREATE OR REPLACE FUNCTION public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.cash_shifts%rowtype; cash_in bigint; refunds bigint; expected bigint; variance bigint; closed_at_ts timestamptz := now();
begin
  if public.current_app_role() is null or not public.has_permission('shifts.force_close') then raise exception 'FORBIDDEN'; end if;
  if p_actual_cash_minor is null or p_actual_cash_minor < 0 then raise exception 'INVALID_AMOUNT'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select cs.* into s from public.cash_shifts cs join public.branches b on b.id = cs.branch_id where cs.id = p_shift and b.company_id = public.current_company_id() for update of cs;
  if not found then raise exception 'SHIFT_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  select coalesce(sum(sp.amount_minor), 0) into cash_in from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
   where sa.branch_id = s.branch_id and sa.occurred_at >= s.opened_at and sa.occurred_at <= closed_at_ts and sp.method = 'cash';
  select coalesce(sum(rl.refund_minor), 0) into refunds from public.returns rt join public.return_lines rl on rl.return_id = rt.id
   where rt.branch_id = s.branch_id and rt.created_at >= s.opened_at and rt.created_at <= closed_at_ts;
  expected := s.opening_cash_minor + cash_in - refunds;
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts set closed_at = closed_at_ts, expected_cash_minor = expected, actual_cash_minor = p_actual_cash_minor, variance_minor = variance, force_closed = true, force_closed_by = auth.uid() where id = p_shift;
  perform public.write_audit('cash_shift.force_closed', 'cash_shift', p_shift::text, jsonb_build_object('closed_at', null), jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance, 'reason', trim(p_reason)), s.branch_id);
  perform public.emit_notification(public.current_company_id(), 'shift.force_closed', case when variance <> 0 then 'warning' else 'info' end, 'إغلاق إداري لوردية', 'فرق الخزينة: ' || (variance / 100.0)::numeric(12,2) || ' ج.م — ' || left(trim(p_reason), 100),
    array['admin','accountant'], s.branch_id, null, 'cash_shift', p_shift::text, 'shifts', 'shift-force:' || p_shift::text);
  return jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance);
end $function$
;

drop trigger if exists cash_shift_snapshot_pinned on public.cash_shifts;
drop function if exists public.cash_shift_snapshot_is_pinned();
drop function if exists public.cash_shift_expected(uuid, timestamptz);
