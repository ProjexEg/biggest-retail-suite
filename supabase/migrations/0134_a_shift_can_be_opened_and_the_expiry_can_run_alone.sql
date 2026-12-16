-- 0134: two things that had no door.
--
-- 1. The console could review a shift and force-close one, but not open one. Since 0131 a cash refund needs an open
--    shift, which is right, and a branch whose till is not running had nobody who could open one: the rule held and
--    the work was impossible. This is the door: a manager opens a shift at a branch with its float.
-- 2. `expire_held_returns()` needs a company in the session, and the Worker's scheduled run has no session. This adds
--    the service-role entry point the cron calls, one company at a time, so the expiry can run without a person.

create or replace function public.console_open_cash_shift(p_branch uuid, p_opening_cash_minor bigint,
  p_cashier uuid default null, p_device_id text default 'console')
 returns uuid language plpgsql security definer set search_path=public
as $function$
declare c uuid := public.current_company_id(); v_role text := public.current_app_role()::text; sid uuid; v_cashier uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if v_role not in ('super_admin','admin','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then
    raise exception 'INVALID_BRANCH';
  end if;
  -- A branch manager opens a shift at his own branch, not at somebody else's.
  if v_role = 'branch_manager' and p_branch is distinct from (select branch_id from public.profiles where id = auth.uid()) then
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
  insert into public.cash_shifts(branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  values (p_branch, coalesce(nullif(btrim(coalesce(p_device_id,'')),''),'console'), v_cashier, now(), p_opening_cash_minor)
  returning id into sid;
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (c, auth.uid(), p_branch, 'shift.opened_console', 'cash_shift', sid::text,
          jsonb_build_object('openingCashMinor', p_opening_cash_minor, 'cashierId', v_cashier));
  return sid;
end $function$;

create or replace function public.expire_held_returns_for(p_company uuid)
 returns jsonb language plpgsql security definer set search_path=public
as $function$
declare v_days int; v_count int := 0; v_row record;
begin
  -- Only the Worker's scheduled run calls this, and it carries the service role, not a person's session.
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  select coalesce((select (value #>> '{}')::numeric from public.settings_versions where company_id = p_company and key = 'returns.held_link_days' order by version desc limit 1),
                  (select (default_value #>> '{}')::numeric from public.setting_definitions where company_id = p_company and key = 'returns.held_link_days'),
                  30)::int into v_days;
  v_days := greatest(1, v_days);
  for v_row in
    select r.id, r.branch_id, r.document_no, r.original_invoice_no, r.created_at
      from public.returns r join public.branches b on b.id = r.branch_id
     where b.company_id = p_company and r.original_sale_id is null and r.held_expired_at is null
       and r.created_at < now() - make_interval(days => v_days)
     for update of r
  loop
    update public.returns set held_expired_at = now() where id = v_row.id;
    insert into public.audit_logs(company_id, branch_id, action, entity, entity_id, after_data)
      values(p_company, v_row.branch_id, 'return.held_expired', 'return', v_row.id::text,
             jsonb_build_object('invoiceNo', v_row.original_invoice_no, 'documentNo', v_row.document_no,
                                'heldSince', v_row.created_at, 'days', v_days, 'by', 'schedule'));
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('company', p_company, 'expired', v_count, 'days', v_days);
end $function$;

revoke all on function public.expire_held_returns_for(uuid) from public;
grant execute on function public.expire_held_returns_for(uuid) to service_role;
