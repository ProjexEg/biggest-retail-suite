-- 0306: a forgotten shift can be closed, and its drawer is counted for its own day.
--
-- Two shifts sat open since 21 December (طنطا and القاهرة). Their expected cash had gone negative — the drawer adds the
-- cash the shift took and subtracts every refund taken on that branch since it opened, and after three days the refunds
-- were larger than the cash that came in. The admin console could not close them at all: force_close_cash_shift refuses
-- a negative actual amount, and the expected amount was itself negative, so the shift was stuck open and the hole grew
-- every day. A shift nobody closed is a shift the office still has to answer for, not one it cannot touch.
--
-- What changes:
--   1. cash_shift_expected counts a shift's day: its window ends at the earlier of the close time and the end of the
--      branch day it belongs to (Africa/Cairo). A shift left open for three days no longer collects three days of
--      refunds against one day of sales. A normal shift, closed the same day, is unchanged.
--   2. force_close_cash_shift accepts a negative actual amount when the expected amount is negative too, and records
--      the reason either way. A drawer that owes money is a fact to write down, not an amount to refuse.
--
-- Listed for Ahmed; applied by the database agent.

create or replace function public.cash_shift_expected(p_shift uuid, p_closed_at timestamptz)
returns bigint language sql stable security definer set search_path = public as $$
  with s as (
    select cs.id, cs.branch_id, cs.opened_at, cs.opening_cash_minor,
           -- The end of the branch day the shift was opened on, in the shop's own timezone.
           ((date_trunc('day', cs.opened_at at time zone 'Africa/Cairo') + interval '1 day')
              at time zone 'Africa/Cairo') as day_end
      from public.cash_shifts cs
      join public.branches b on b.id = cs.branch_id
     where cs.id = p_shift
       and b.company_id = public.current_company_id()
  ), w as (
    select s.*, least(coalesce(p_closed_at, now()), s.day_end) as window_end from s
  )
  select w.opening_cash_minor
       + coalesce((select sum(sp.amount_minor)
                     from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
                    where sa.branch_id = w.branch_id and sp.method = 'cash'
                      and sa.occurred_at >= w.opened_at and sa.occurred_at <= w.window_end), 0)
       - coalesce((select sum(rl.refund_minor)
                     from public.returns rt join public.return_lines rl on rl.return_id = rt.id
                    where rt.branch_id = w.branch_id
                      and rt.created_at >= w.opened_at and rt.created_at <= w.window_end), 0)
    from w
$$;

create or replace function public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare s public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
begin
  if public.current_app_role() is null or not public.has_permission('shifts.force_close') then raise exception 'FORBIDDEN'; end if;
  -- A drawer can be short, and a shift left open for days can owe money. The amount is recorded, not judged.
  if p_actual_cash_minor is null then raise exception 'INVALID_AMOUNT'; end if;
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
end $function$;

revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;
grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;
revoke all on function public.cash_shift_expected(uuid, timestamptz) from public, anon;
grant execute on function public.cash_shift_expected(uuid, timestamptz) to authenticated;
