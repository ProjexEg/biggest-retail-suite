-- 0284: a forced close counts the money that happened, not the money that is dated for later.
--
-- On 21 Dec a test shift on فرع القاهرة was opened at 07:34 and force-closed a minute later with no sales on it. The
-- console asked for the cash counted in the drawer, 0, and the shift closed with «المتوقع 11,140 ج.م» and a variance of
-- -11,140. The money was real; the shift was not.
--
-- force_close_cash_shift (0271) sums cash payments with `sa.occurred_at >= s.opened_at` and refunds with
-- `rt.created_at >= s.opened_at`, and stops there: no upper bound. Every cash sale dated after the shift opened counts,
-- however far into the future it is dated, and this database carries invoices dated up to 27 December. The normal close
-- in the same file bounds both ends (`<= closed_at_ts`, 0271 line 238); the forced close was left behind when that one
-- was fixed.
--
-- Both sums now stop at the moment of the close. A future-dated sale is still a sale - it is counted when its day
-- comes, on the shift that is open then - but it is not money in this drawer tonight.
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
end $function$;

revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;
grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;
