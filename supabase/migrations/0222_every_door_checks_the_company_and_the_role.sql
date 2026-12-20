-- 0222: every door checks the company and the role.
--
-- Seven holes the audit found, each closed where it is, none of them changing a figure:
--
-- 1. Three views in public ran with their owner's rights (postgres) instead of the caller's, so the row rules of the
--    tables underneath never applied. A Cairo branch account read 1,304 invoices across 5 branches through
--    sales_unified instead of the 323 in its own, and 2,583 lines instead of 657. supplier_return_documents has the
--    same hole and is empty today. The other three views (inventory_balances, stock_balances, sync_devices_safe)
--    already run as the caller.
-- 2. sync_devices carries token_hash, the hash of a till's device token, and every signed-in account could select the
--    whole table. The console reads sync_devices_safe instead; that view now runs with its owner's rights and filters
--    by the caller's company, so it keeps working without the table grant.
-- 3. record_online_payment_movement is security definer and checked nothing: a branch account calling it for an online
--    order it cannot even read wrote a cashbox income movement for that order's total (rolled back in the test). It
--    now demands the same company and the same orders.verify_payment permission its only real caller,
--    set_order_payment_status, already demands.
-- 4. online_orders already refused direct writes through the table grant, but its row rules still allowed any
--    authenticated account that is not the server operator to write and delete. The grant is stated again here and
--    the rules now allow reads only, so a restored grant cannot reopen the door. Every write goes through the RPCs.
-- 5. on_hand_at and console_branch_location are security definer and answered for any company's location and branch.
--    Both now answer only inside the caller's company.
-- 6. current_app_role() is null for a signed-in account with no active profile, and `null not in (...)` is null, so a
--    deactivated account walked through every role-only check in the write paths below. The checks now compare
--    coalesce(current_app_role()::text,''), and the profile guard of 0191 asks whether there is a signed-in account at
--    all instead of whether a role came back.
-- 7. customers already has a separate insert policy with its own with check (customers_company_insert, company_id =
--    current_company_id()); nothing to change, noted so the audit does not look unfinished.
-- 8. A sale rung at a branch reaches the cloud through process_branch_outbox, and the payload has carried cashierName
--    and cashierId since the till started sending them (apps/branch-agent/src/sales.ts:132-159). The cloud dropped
--    both: sales has no column for either, so a sale that came up from a device has no cashier on it and the shift
--    trigger cannot supply one (the session belongs to the device, not the person). The two columns exist now and the
--    ingest writes them, empty when the payload has none.

-- 1 ---------------------------------------------------------------------------------------------------------------------
alter view public.sales_unified set (security_invoker = on);
alter view public.sales_unified_lines set (security_invoker = on);
alter view public.supplier_return_documents set (security_invoker = on);

-- 2 ---------------------------------------------------------------------------------------------------------------------
revoke select on public.sync_devices from authenticated;

create or replace view public.sync_devices_safe as
  select id, company_id, branch_id, last_cursor, last_seen_at, active
  from public.sync_devices
  where company_id = public.current_company_id() or auth.uid() is null;
alter view public.sync_devices_safe set (security_invoker = off);
grant select on public.sync_devices_safe to authenticated, service_role;

-- 3 ---------------------------------------------------------------------------------------------------------------------
create or replace function public.record_online_payment_movement(p_order uuid, p_kind text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare o public.online_orders%rowtype; cfg public.online_payment_settings%rowtype;
begin
  if p_kind not in ('income','refund') then raise exception 'INVALID_ONLINE_PAYMENT_KIND'; end if;
  select * into o from public.online_orders where id = p_order;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  -- A signed-in account acts for one company and needs the payment permission. The server key has no account and is
  -- gated by the key itself, exactly as set_order_payment_status treats it.
  if auth.uid() is not null then
    if o.company_id is distinct from public.current_company_id() then raise exception 'ORDER_NOT_FOUND'; end if;
    if coalesce(public.current_app_role()::text, '') = '' or not public.has_permission('orders.verify_payment') then
      raise exception 'FORBIDDEN';
    end if;
  end if;
  select * into cfg from public.online_payment_settings where company_id = o.company_id;
  -- No destination chosen yet: record nothing rather than invent a cashbox.
  if not found or not cfg.enabled or cfg.cashbox_id is null then return; end if;
  -- One movement per order per kind, so a repeated payment update cannot double the money.
  if exists(select 1 from public.cashbox_movements where reference_type = 'online_order' and reference_id = p_order and kind = p_kind) then return; end if;
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason)
  values(cfg.cashbox_id, p_kind, o.total_minor, 'online_order', p_order, auth.uid(),
    case p_kind when 'income' then 'تحصيل طلب أونلاين ' else 'استرداد طلب أونلاين ' end || coalesce(o.order_no, ''));
end $$;

-- 4 ---------------------------------------------------------------------------------------------------------------------
revoke insert, update, delete on public.online_orders from authenticated, anon;

drop policy if exists company_isolation_orders on public.online_orders;
drop policy if exists server_operator_denied on public.online_orders;

create policy company_isolation_orders on public.online_orders
  for select to public
  using ((company_id = public.current_company_id())
     and (public.current_app_role() = any (array['super_admin','admin','accountant','online_manager','stock_keeper']::public.app_role[])));

create policy server_operator_denied on public.online_orders
  as restrictive
  for select to authenticated
  using ((select public.current_app_role()) is distinct from 'server_operator'::public.app_role);

-- 5 ---------------------------------------------------------------------------------------------------------------------
create or replace function public.on_hand_at(p_location uuid, p_variant uuid)
returns integer language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(sm.quantity_delta), 0)::integer
  from public.stock_movements sm
  where sm.location_id = p_location
    and sm.variant_id = p_variant
    and (auth.uid() is null
         or exists (select 1 from public.locations l
                    where l.id = sm.location_id and l.company_id = public.current_company_id()))
$$;

create or replace function public.console_branch_location(p_branch uuid)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select l.id
  from public.locations l
  join public.branches b on b.id = l.branch_id
  where l.branch_id = p_branch
    and l.kind = 'branch'
    and l.active
    and (auth.uid() is null or b.company_id = public.current_company_id())
  order by l.name
  limit 1
$$;

-- 6 ---------------------------------------------------------------------------------------------------------------------
create or replace function public.profiles_privileges_stay_with_managers()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role is not distinct from old.role
     and new.custom_role_id is not distinct from old.custom_role_id
     and new.active is not distinct from old.active
     and new.branch_id is not distinct from old.branch_id
     and new.company_id is not distinct from old.company_id then
    return new;
  end if;
  -- No signed-in account: the service role, a migration or the API worker. Those are gated by their own key.
  if auth.uid() is null then return new; end if;
  if coalesce(public.current_app_role()::text, '') not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  return new;
end $$;

-- A signed-in account with no active profile has no role, and `null not in (...)` is null, so every role-only guard
-- below let it through. Rewriting the guard in place keeps the body exactly as it is everywhere else; the list is the
-- write paths that a role alone gates and that no server key calls.
-- 8 ---------------------------------------------------------------------------------------------------------------------
alter table public.sales add column if not exists cashier_id text;
alter table public.sales add column if not exists cashier_name text;

do $$
declare d text; n integer := 0;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  if position('cashier_name' in d) = 0 then
    d := replace(d,
      'insert into public.sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at)',
      'insert into public.sales(id,company_id,branch_id,device_id,invoice_no,customer_id,subtotal_minor,discount_minor,tax_minor,total_minor,paid_minor,status,occurred_at,cashier_id,cashier_name)');
    d := replace(d,
      '''posted'',(payload->>''occurredAt'')::timestamptz);',
      '''posted'',(payload->>''occurredAt'')::timestamptz,nullif(payload->>''cashierId'',''''),nullif(payload->>''cashierName'',''''));');
    if position('cashier_name' in d) = 0 then raise exception 'INGEST_REWRITE_MISSED'; end if;
    execute d; n := n + 1;
  end if;
  raise notice 'ingest carries the cashier: %', n;
end $$;

do $$
declare f record; d text; n integer := 0;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public'
      and p.proname = any (array[
        'assign_custom_role','create_custom_role','delete_custom_role','set_custom_role_permissions',
        'close_cash_shift','review_cash_shift',
        'delete_stock_transfer','dispatch_stock_transfer','receive_stock_transfer','refuse_stock_transfer',
        'post_unmatched_return','post_sale_return','record_attendance','return_online_order',
        'set_collection_rating_hidden','set_model_discount','set_size_price','set_size_prices','set_variant_price',
        'issue_server_signin','notification_catalog','generate_attendance_absences',
        'decide_attendance_dispute','decide_attendance_leave','dispute_attendance'])
  loop
    d := pg_get_functiondef(f.oid);
    if position('coalesce(public.current_app_role()::text' in d) = 0 then
      d := replace(d, 'public.current_app_role()::text not in (', 'coalesce(public.current_app_role()::text,'''') not in (');
      d := replace(d, 'public.current_app_role() not in (', 'coalesce(public.current_app_role()::text,'''') not in (');
      execute d;
      n := n + 1;
    end if;
  end loop;
  raise notice 'role guards rewritten: %', n;
end $$;
