-- 0285: one drawer, one formula — and a closed shift is a snapshot, not a live figure.
--
-- Decision taken by the owner on 21 Dec: the drawer's expected cash is the cash the shop took minus what it refunded,
-- between the moment the shift opened and the moment it closed. Cashbox movements (office expenses, top-ups, transfers)
-- are not part of that figure.
--
-- Two defects follow from having two close paths:
--
-- 1. close_cash_shift (0271) and force_close_cash_shift (0271/0284) computed the same drawer two different ways: the
--    normal close added cashbox income and subtracted cashbox expenses and transfers, the forced close ignored them and
--    instead subtracted the return lines. The same shift closed normally or administratively gave two different numbers.
--    Both now call one function, cash_shift_expected(shift, closed_at), so the answer cannot drift between paths again.
--
-- 2. Nothing stopped a closed shift's stored figures from being rewritten later. The number on a closed shift is the
--    record of what the drawer held that night; it must only change through a correction that says why. A trigger now
--    refuses any change to expected/actual/variance on a closed shift unless the session carries a reason
--    (app.cash_shift_correction_reason), and writes the before/after to the audit log itself when it does.
--
-- What this migration deliberately does not do: it does not recompute the 257 closed shifts. Their stored figures came
-- from the branch devices that closed them and are the record of that moment; rewriting them would replace history with
-- today's arithmetic. The one shift whose figure is known to be wrong (57f4544d, Alexandria, closed administratively with
-- three invoices dated after the close) is corrected separately, through the trigger, with its reason recorded.

create or replace function public.cash_shift_expected(p_shift uuid, p_closed_at timestamptz)
returns bigint language sql stable security definer set search_path = public as $$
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
   where s.id = p_shift
$$;

revoke all on function public.cash_shift_expected(uuid, timestamptz) from public, anon;
grant execute on function public.cash_shift_expected(uuid, timestamptz) to authenticated, service_role;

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

create or replace function public.force_close_cash_shift(p_shift uuid, p_actual_cash_minor bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $function$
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
end $function$;

-- A closed shift's money is a snapshot. It moves only for a correction that says why, and the correction records itself.
create or replace function public.cash_shift_snapshot_is_pinned()
returns trigger language plpgsql security definer set search_path = public as $$
declare reason text; company uuid;
begin
  if new.expected_cash_minor is not distinct from old.expected_cash_minor
     and new.actual_cash_minor is not distinct from old.actual_cash_minor
     and new.variance_minor is not distinct from old.variance_minor then
    return new;
  end if;
  reason := nullif(trim(coalesce(current_setting('app.cash_shift_correction_reason', true), '')), '');
  if reason is null or length(reason) < 5 then
    raise exception 'CLOSED_SHIFT_IS_A_SNAPSHOT';
  end if;
  select b.company_id into company from public.branches b where b.id = old.branch_id;
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, before_data, after_data)
  values (company, auth.uid(), old.branch_id, 'cash_shift.corrected', 'cash_shift', old.id::text,
    jsonb_build_object('expected_cash_minor', old.expected_cash_minor, 'actual_cash_minor', old.actual_cash_minor, 'variance_minor', old.variance_minor),
    jsonb_build_object('expected_cash_minor', new.expected_cash_minor, 'actual_cash_minor', new.actual_cash_minor, 'variance_minor', new.variance_minor, 'reason', reason));
  return new;
end $$;

drop trigger if exists cash_shift_snapshot_pinned on public.cash_shifts;
create trigger cash_shift_snapshot_pinned
  before update on public.cash_shifts
  for each row
  when (old.closed_at is not null)
  execute function public.cash_shift_snapshot_is_pinned();

-- Proves its own result: both close paths answer from the one function, the snapshot guard is on, and the figures the
-- two already-corrected Cairo shifts carry are what the shared formula says.
do $$
declare c bigint; ok_close boolean; ok_force boolean; has_trigger boolean;
begin
  select position('cash_shift_expected(' in p.prosrc) > 0 into ok_close
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='close_cash_shift';
  select position('cash_shift_expected(' in p.prosrc) > 0 into ok_force
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname='force_close_cash_shift';
  if ok_close is not true or ok_force is not true then raise exception 'CLOSE_PATHS_STILL_COMPUTE_THEIR_OWN_WAY'; end if;

  select exists(select 1 from pg_trigger where tgrelid='public.cash_shifts'::regclass and tgname='cash_shift_snapshot_pinned' and tgenabled <> 'D')
    into has_trigger;
  if has_trigger is not true then raise exception 'SNAPSHOT_GUARD_MISSING'; end if;

  -- The two figures below are the two corrected Cairo shifts on the live database. A database that does not carry them
  -- - a fresh install, CI, the throw-away database test:db builds - has nothing to compare, and cash_shift_expected
  -- answers null for a shift that is not there, so each check runs only where its shift exists. Without this guard the
  -- migration failed on an empty database before it ever reached the tests.
  if exists (select 1 from public.cash_shifts where id = 'f6fdda86-4d82-42fc-b302-66b506e7b7de') then
    select public.cash_shift_expected('f6fdda86-4d82-42fc-b302-66b506e7b7de','2026-12-21 05:35:28.414828+00') into c;
    if c is distinct from 0 then raise exception 'SHARED_FORMULA_DISAGREES_ON_THE_TEST_SHIFT: %', c; end if;
  end if;
  if exists (select 1 from public.cash_shifts where id = '4d50d4d9-13c0-4602-9474-8f7f8968bb24') then
    select public.cash_shift_expected('4d50d4d9-13c0-4602-9474-8f7f8968bb24','2026-12-20 21:36:12.982086+00') into c;
    if c is distinct from 250000 then raise exception 'SHARED_FORMULA_DISAGREES_ON_THE_SECOND_SHIFT: %', c; end if;
  end if;
end $$;
