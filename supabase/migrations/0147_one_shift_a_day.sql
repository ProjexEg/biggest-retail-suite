-- 0147: one shift a day per branch, inside a window the admin sets.
--
-- There are no shift handovers: a branch's day is one shift, started once and closed once. The window (start and end)
-- is the admin's to set per branch, and a start more than half an hour after it is recorded as late so the variance
-- report can show it. The reconciliation is untouched: opening cash, expected cash, actual cash, the variance, the
-- z-report and the office review stay exactly as they were.
--
-- The 136 shifts already recorded need nothing: they are already one per branch-day, and their window columns stay
-- empty, which reads correctly as "before the schedule existed".

alter table public.branches add column if not exists shift_start_time time;
alter table public.branches add column if not exists shift_end_time time;
alter table public.cash_shifts add column if not exists shift_started_late boolean;

comment on column public.branches.shift_start_time is 'When the branch day starts, set by the admin. Null means no window yet.';
comment on column public.branches.shift_end_time is 'When the branch day ends, set by the admin.';
comment on column public.cash_shifts.shift_started_late is 'Null when the branch had no window; true when the day was started more than 30 minutes after it.';

-- One shift per branch per day, enforced by the database rather than by whoever is at the counter.
create unique index if not exists cash_shifts_one_per_branch_day
  on public.cash_shifts (branch_id, ((opened_at at time zone 'Africa/Cairo')::date));

CREATE OR REPLACE FUNCTION public.console_open_cash_shift(p_branch uuid, p_opening_cash_minor bigint, p_cashier uuid DEFAULT NULL::uuid, p_device_id text DEFAULT 'console'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); v_role text := public.current_app_role()::text; sid uuid; v_cashier uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if v_role not in ('super_admin','admin','branch') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then
    raise exception 'INVALID_BRANCH';
  end if;
  -- A branch manager opens a shift at his own branch, not at somebody else's.
  if v_role = 'branch' and p_branch is distinct from (select branch_id from public.profiles where id = auth.uid()) then
    raise exception 'FORBIDDEN_BRANCH';
  end if;
  if p_opening_cash_minor is null or p_opening_cash_minor < 0 or p_opening_cash_minor > 100000000000 then
    raise exception 'INVALID_OPENING_CASH';
  end if;
  v_cashier := coalesce(p_cashier, auth.uid());
  if not exists (select 1 from public.profiles where id = v_cashier and company_id = c and active
                   and (branch_id = p_branch or branch_id is null)) then
    raise exception 'INVALID_CASHIER';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_cashier::text, 31));
  if exists (select 1 from public.cash_shifts where cashier_id = v_cashier and closed_at is null) then
    raise exception 'SHIFT_ALREADY_OPEN';
  end if;
  -- One shift per branch per day. Nobody hands over to anybody: the branch's day is one shift, whatever the hour.
  if exists (select 1 from public.cash_shifts
              where branch_id = p_branch
                and (opened_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date) then
    raise exception 'SHIFT_ALREADY_TODAY';
  end if;
  insert into public.cash_shifts(branch_id, device_id, cashier_id, opened_at, opening_cash_minor, shift_started_late)
  values (p_branch, coalesce(nullif(btrim(coalesce(p_device_id,'')),''),'console'), v_cashier, now(), p_opening_cash_minor,
          -- The admin sets the branch's window; a start more than half an hour after it is late, and a branch with no
          -- window set records nothing rather than guessing.
          (select case when b.shift_start_time is null then null
                       else (now() at time zone 'Africa/Cairo')::time > b.shift_start_time + interval '30 minutes' end
             from public.branches b where b.id = p_branch))
  returning id into sid;
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (c, auth.uid(), p_branch, 'shift.opened_console', 'cash_shift', sid::text,
          jsonb_build_object('openingCashMinor', p_opening_cash_minor, 'cashierId', v_cashier));
  return sid;
end $function$
