-- Rollback for 0306: restores cash_shift_expected and force_close_cash_shift to the bodies
-- production ran before the migration (no day_end cap, negative actual refused), with their grants.

CREATE OR REPLACE FUNCTION public.cash_shift_expected(p_shift uuid, p_closed_at timestamp with time zone)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.opening_cash_minor
       + coalesce((select sum(sp.amount_minor)
                     from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
                    where sa.branch_id = s.branch_id and sp.method = 'cash'
                      and sa.occurred_at >= s.opened_at and sa.occurred_at <= p_closed_at), 0)
       - coalesce((select sum(rl.refund_minor)
                     from public.returns rt join public.return_lines rl on rl.return_id = rt.id
                    where rt.branch_id = s.branch_id
                      and rt.created_at >= s.opened_at and rt.created_at <= p_closed_at), 0)
    from public.cash_shifts s
    join public.branches b on b.id = s.branch_id
   where s.id = p_shift
     and b.company_id = public.current_company_id()
$function$
;

CREATE OR REPLACE FUNCTION public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
begin
  if public.current_app_role() is null or not public.has_permission('shifts.force_close') then raise exception 'FORBIDDEN'; end if;
  if p_actual_cash_minor is null or p_actual_cash_minor < 0 then raise exception 'INVALID_AMOUNT'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select cs.* into s from public.cash_shifts cs join public.branches b on b.id = cs.branch_id where cs.id = p_shift and b.company_id = public.current_company_id() for update of cs;
  if not found then raise exception 'SHIFT_NOT_FOUND'; end if;
  if s.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  expected := public.cash_shift_expected(p_shift, closed_at_ts);
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts set closed_at = closed_at_ts, expected_cash_minor = expected, actual_cash_minor = p_actual_cash_minor, variance_minor = variance, force_closed = true, force_closed_by = auth.uid() where id = p_shift;
  perform public.write_audit('cash_shift.force_closed', 'cash_shift', p_shift::text, jsonb_build_object('closed_at', null), jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance, 'reason', trim(p_reason)), s.branch_id);
  perform public.emit_notification(public.current_company_id(), 'shift.force_closed', case when variance <> 0 then 'warning' else 'info' end, 'إغلاق إداري لوردية', 'فرق الخزينة: ' || (variance / 100.0)::numeric(12,2) || ' ج.م — ' || left(trim(p_reason), 100),
    array['admin','accountant'], s.branch_id, null, 'cash_shift', p_shift::text, 'shifts', 'shift-force:' || p_shift::text);
  return jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor, 'variance_minor', variance);
end $function$
;

revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;
grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;
revoke all on function public.cash_shift_expected(uuid, timestamptz) from public, anon;
grant execute on function public.cash_shift_expected(uuid, timestamptz) to authenticated;
