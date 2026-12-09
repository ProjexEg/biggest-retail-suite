-- 0027: (A) online-order payment / shipping lifecycle + event trail, (B) real notification system,
--       (C) server-side overview statistics, (D) attendance: scoped + dated rules, holidays, leaves & permissions,
--       disputes, automatic absences and explicit (documented) period recalculation.
-- Everything is additive and idempotent. Browser clients keep SELECT-only table access; every write is a
-- SECURITY DEFINER RPC that re-checks the caller on the server.

-- =============================================================================================
-- A. Online orders: payment status can only change through an authorised verification RPC
-- =============================================================================================
alter table public.online_orders
  add column if not exists payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid','awaiting_verification','paid','failed','refunded')),
  add column if not exists payment_method text,
  add column if not exists payment_reference text,
  add column if not exists payment_verified_by uuid references public.profiles(id),
  add column if not exists payment_verified_at timestamptz,
  add column if not exists shipping_status text not null default 'not_shipped'
    check (shipping_status in ('not_shipped','preparing','shipped','delivered','returned')),
  add column if not exists internal_note text;

create index if not exists online_orders_company_payment_idx on public.online_orders(company_id, payment_status);

create table if not exists public.online_order_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  order_id uuid not null references public.online_orders(id) on delete cascade,
  kind text not null check (kind in ('created','status','payment','shipping','note')),
  from_value text,
  to_value text,
  actor_id uuid references public.profiles(id),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists online_order_events_order_idx on public.online_order_events(order_id, created_at);
alter table public.online_order_events enable row level security;
drop policy if exists online_order_events_company_read on public.online_order_events;
create policy online_order_events_company_read on public.online_order_events for select
  using (company_id = public.current_company_id());
revoke all on public.online_order_events from anon;
grant select on public.online_order_events to authenticated;

-- Guard: payment columns are read-only for browser sessions unless the verification RPC sets the flag; a paid
-- order cannot be cancelled before the payment is refunded; shipping status follows the order status.
create or replace function public.online_order_guard() returns trigger language plpgsql as $$
begin
  if (new.payment_status, new.payment_method, new.payment_reference, new.payment_verified_by, new.payment_verified_at)
     is distinct from
     (old.payment_status, old.payment_method, old.payment_reference, old.payment_verified_by, old.payment_verified_at) then
    -- Block API roles (authenticated/anon) unless the verification RPC set the flag. The decision is based on the database role,
    -- NOT on auth.uid(): seed scripts and the SQL editor may carry a JWT subject while running as the owner.
    if current_user in ('authenticated','anon') and coalesce(current_setting('app.payment_rpc', true), '') <> '1' then
      raise exception 'PAYMENT_STATUS_VIA_VERIFICATION_ONLY';
    end if;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'cancelled' and old.payment_status = 'paid' then raise exception 'REFUND_PAYMENT_FIRST'; end if;
    new.shipping_status := case new.status
      when 'preparing' then 'preparing' when 'shipped' then 'shipped' when 'fulfilled' then 'delivered'
      else new.shipping_status end;
  end if;
  return new;
end $$;
drop trigger if exists online_orders_guard on public.online_orders;
create trigger online_orders_guard before update on public.online_orders
  for each row execute function public.online_order_guard();

create or replace function public.online_order_log() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.online_order_events(company_id, order_id, kind, to_value, actor_id) values (new.company_id, new.id, 'created', new.status, auth.uid());
    return new;
  end if;
  if new.status is distinct from old.status then
    insert into public.online_order_events(company_id, order_id, kind, from_value, to_value, actor_id) values (new.company_id, new.id, 'status', old.status, new.status, auth.uid());
  end if;
  if new.payment_status is distinct from old.payment_status then
    insert into public.online_order_events(company_id, order_id, kind, from_value, to_value, actor_id, note) values (new.company_id, new.id, 'payment', old.payment_status, new.payment_status, auth.uid(), new.payment_reference);
  end if;
  if new.shipping_status is distinct from old.shipping_status then
    insert into public.online_order_events(company_id, order_id, kind, from_value, to_value, actor_id) values (new.company_id, new.id, 'shipping', old.shipping_status, new.shipping_status, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists online_orders_log_ins on public.online_orders;
create trigger online_orders_log_ins after insert on public.online_orders for each row execute function public.online_order_log();
drop trigger if exists online_orders_log_upd on public.online_orders;
create trigger online_orders_log_upd after update on public.online_orders for each row execute function public.online_order_log();

-- Only super_admin / admin / accountant may change payment state. Opening WhatsApp or sending a message never calls this.
create or replace function public.set_order_payment_status(p_order uuid, p_status text, p_method text default null, p_reference text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ok boolean;
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin','accountant') then raise exception 'FORBIDDEN'; end if;
  if p_status not in ('unpaid','awaiting_verification','paid','failed','refunded') then raise exception 'INVALID_PAYMENT_STATUS'; end if;
  select * into o from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  ok := (o.payment_status = 'unpaid' and p_status in ('awaiting_verification','paid','failed'))
     or (o.payment_status = 'awaiting_verification' and p_status in ('paid','failed','unpaid'))
     or (o.payment_status = 'failed' and p_status in ('unpaid','awaiting_verification'))
     or (o.payment_status = 'paid' and p_status = 'refunded');
  if not ok then raise exception 'INVALID_PAYMENT_TRANSITION'; end if;
  if o.status = 'cancelled' and p_status in ('paid','awaiting_verification') then raise exception 'ORDER_CANCELLED'; end if;
  p_reference := nullif(trim(coalesce(p_reference, '')), ''); p_note := nullif(trim(coalesce(p_note, '')), '');
  if p_status in ('paid','refunded') and coalesce(length(coalesce(p_reference, p_note)), 0) < 3 then raise exception 'PAYMENT_EVIDENCE_REQUIRED'; end if;
  perform set_config('app.payment_rpc', '1', true);
  update public.online_orders set payment_status = p_status,
         payment_method = coalesce(nullif(trim(p_method), ''), payment_method),
         payment_reference = coalesce(p_reference, p_note, payment_reference),
         payment_verified_by = case when p_status = 'paid' then auth.uid() else payment_verified_by end,
         payment_verified_at = case when p_status = 'paid' then now() else payment_verified_at end
   where id = p_order;
  perform set_config('app.payment_rpc', '0', true);
  perform public.write_audit('online_order.payment_changed', 'online_order', p_order::text,
    jsonb_build_object('payment_status', o.payment_status),
    jsonb_build_object('payment_status', p_status, 'method', p_method, 'reference', p_reference, 'note', p_note));
end $$;
revoke all on function public.set_order_payment_status(uuid,text,text,text,text) from public, anon;
grant execute on function public.set_order_payment_status(uuid,text,text,text,text) to authenticated;

-- Internal note on an order (no state change).
create or replace function public.add_order_note(p_order uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id();
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin','accountant','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if coalesce(length(trim(p_note)), 0) < 2 then raise exception 'NOTE_REQUIRED'; end if;
  if not exists (select 1 from public.online_orders where id = p_order and company_id = c) then raise exception 'ORDER_NOT_FOUND'; end if;
  insert into public.online_order_events(company_id, order_id, kind, actor_id, note) values (c, p_order, 'note', auth.uid(), trim(p_note));
end $$;
revoke all on function public.add_order_note(uuid,text) from public, anon;
grant execute on function public.add_order_note(uuid,text) to authenticated;

-- A size/colour can sell out after the order was created: re-reserve every line, all-or-nothing.
create or replace function public.re_reserve_online_order(p_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare o public.online_orders%rowtype; ln record; loc uuid; missing text[] := '{}'; n integer := 0;
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into o from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.status not in ('pending','confirmed') then raise exception 'ORDER_NOT_RESERVABLE'; end if;
  for ln in select ol.variant_id, ol.quantity, v.sku from public.online_order_lines ol join public.variants v on v.id = ol.variant_id where ol.order_id = p_order loop
    if exists (select 1 from public.stock_reservations where order_id = p_order and variant_id = ln.variant_id and status = 'active' and expires_at > now()) then continue; end if;
    select location_id into loc from public.stock_reservations where order_id = p_order and variant_id = ln.variant_id order by created_at desc limit 1;
    if loc is null then select id into loc from public.locations where company_id = o.company_id and kind = 'online' and active limit 1; end if;
    begin
      perform public.reserve_online_stock(o.company_id, p_order, loc, ln.variant_id, ln.quantity, 120);
      n := n + 1;
    exception when others then
      missing := missing || ln.sku;
    end;
  end loop;
  if cardinality(missing) > 0 then raise exception 'ORDER_LINES_UNAVAILABLE: %', array_to_string(missing, ', '); end if;
  perform public.write_audit('online_order.re_reserved', 'online_order', p_order::text, null, jsonb_build_object('lines', n));
  return n;
end $$;
revoke all on function public.re_reserve_online_order(uuid) from public, anon;
grant execute on function public.re_reserve_online_order(uuid) to authenticated;

-- =============================================================================================
-- B. Notifications
-- =============================================================================================
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  recipient_user_id uuid references public.profiles(id) on delete cascade,
  recipient_roles text[] not null default '{}',
  branch_id uuid references public.branches(id),
  kind text not null,
  severity text not null default 'info' check (severity in ('info','warning','critical')),
  title text not null,
  body text,
  entity text,
  entity_id text,
  link_module text,
  source text not null default 'system',
  dedupe_key text,
  created_at timestamptz not null default now()
);
create unique index if not exists notifications_dedupe_idx on public.notifications(company_id, dedupe_key) where dedupe_key is not null;
create index if not exists notifications_company_created_idx on public.notifications(company_id, created_at desc);

create table if not exists public.notification_states (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz,
  archived_at timestamptz,
  primary key (notification_id, user_id)
);
alter table public.notifications enable row level security;
alter table public.notification_states enable row level security;

-- Visibility = same company AND (addressed to me OR (role/branch audience matches me)). super_admin sees every audience.
create or replace function public.can_see_notification(p_company uuid, p_user uuid, p_roles text[], p_branch uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_company = public.current_company_id() and (
    p_user = auth.uid()
    or (p_user is null and (
         public.current_app_role()::text = 'super_admin'
         or ((cardinality(p_roles) = 0 or public.current_app_role()::text = any (p_roles))
             and (p_branch is null
                  or public.current_app_role()::text in ('admin','accountant')
                  or p_branch = (select pr.branch_id from public.profiles pr where pr.id = auth.uid()))))))
$$;
grant execute on function public.can_see_notification(uuid,uuid,text[],uuid) to authenticated;

drop policy if exists notifications_visible on public.notifications;
create policy notifications_visible on public.notifications for select
  using (public.can_see_notification(company_id, recipient_user_id, recipient_roles, branch_id));
drop policy if exists notification_states_own on public.notification_states;
create policy notification_states_own on public.notification_states for select using (user_id = auth.uid());
revoke all on public.notifications, public.notification_states from anon;
grant select on public.notifications, public.notification_states to authenticated;

-- Internal emitter: de-duplicates on (company, dedupe_key). Not callable by clients.
create or replace function public.emit_notification(p_company uuid, p_kind text, p_severity text, p_title text, p_body text, p_roles text[], p_branch uuid, p_user uuid, p_entity text, p_entity_id text, p_module text, p_dedupe text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.notifications(company_id, recipient_user_id, recipient_roles, branch_id, kind, severity, title, body, entity, entity_id, link_module, dedupe_key)
  values (p_company, p_user, coalesce(p_roles, '{}'), p_branch, p_kind, coalesce(p_severity, 'info'), p_title, p_body, p_entity, p_entity_id, p_module, p_dedupe)
  on conflict (company_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.emit_notification(uuid,text,text,text,text,text[],uuid,uuid,text,text,text,text) from public, anon, authenticated;

create or replace function public.my_notifications(p_limit integer default 30, p_offset integer default 0, p_unread_only boolean default false, p_archived boolean default false)
returns table(id uuid, kind text, severity text, title text, body text, entity text, entity_id text, link_module text, branch_id uuid, created_at timestamptz, read_at timestamptz, archived_at timestamptz, source text)
language sql stable security invoker set search_path = public as $$
  select n.id, n.kind, n.severity, n.title, n.body, n.entity, n.entity_id, n.link_module, n.branch_id, n.created_at, s.read_at, s.archived_at, n.source
    from public.notifications n
    left join public.notification_states s on s.notification_id = n.id and s.user_id = auth.uid()
   where ((p_archived and s.archived_at is not null) or (not p_archived and s.archived_at is null))
     and (not p_unread_only or s.read_at is null)
   order by n.created_at desc
   limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
$$;
grant execute on function public.my_notifications(integer,integer,boolean,boolean) to authenticated;

create or replace function public.unread_notification_count()
returns integer language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.notifications n
   left join public.notification_states s on s.notification_id = n.id and s.user_id = auth.uid()
   where s.read_at is null and s.archived_at is null
$$;
grant execute on function public.unread_notification_count() to authenticated;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or public.current_company_id() is null then raise exception 'FORBIDDEN'; end if;
  insert into public.notification_states(notification_id, user_id, read_at)
  select x.id, auth.uid(), now() from public.notifications x
   where (p_ids is null or x.id = any (p_ids)) and public.can_see_notification(x.company_id, x.recipient_user_id, x.recipient_roles, x.branch_id)
  on conflict (notification_id, user_id) do update set read_at = coalesce(public.notification_states.read_at, excluded.read_at);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

create or replace function public.archive_notifications(p_ids uuid[], p_restore boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or public.current_company_id() is null then raise exception 'FORBIDDEN'; end if;
  insert into public.notification_states(notification_id, user_id, read_at, archived_at)
  select x.id, auth.uid(), now(), case when p_restore then null else now() end from public.notifications x
   where x.id = any (p_ids) and public.can_see_notification(x.company_id, x.recipient_user_id, x.recipient_roles, x.branch_id)
  on conflict (notification_id, user_id) do update set archived_at = case when p_restore then null else now() end,
    read_at = coalesce(public.notification_states.read_at, excluded.read_at);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.archive_notifications(uuid[],boolean) from public, anon;
grant execute on function public.archive_notifications(uuid[],boolean) to authenticated;

-- Event-driven notifications (each tied to a real record; dedupe keys stop repeats).
create or replace function public.trg_notify_new_online_order() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.emit_notification(new.company_id, 'order.new', 'info', 'طلب إلكتروني جديد', 'رقم الطلب ' || new.order_no || ' بانتظار المراجعة والتأكيد',
    array['admin'], null, null, 'online_order', new.id::text, 'orders', 'order:' || new.id::text);
  return new;
end $$;
drop trigger if exists notify_new_online_order on public.online_orders;
create trigger notify_new_online_order after insert on public.online_orders for each row execute function public.trg_notify_new_online_order();

create or replace function public.trg_notify_permission_grant() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform public.emit_notification(new.company_id, 'approval.requested', 'warning', 'طلب موافقة جديد', 'الصلاحية: ' || new.permission || ' — السبب: ' || left(new.reason, 120),
      array['admin'], null, null, 'permission_grant', new.id::text, 'approvals', 'grant:' || new.id::text);
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('approved','rejected') then
    perform public.emit_notification(new.company_id, 'approval.decided', case when new.status = 'approved' then 'info' else 'warning' end,
      case when new.status = 'approved' then 'تمت الموافقة على طلبك' else 'تم رفض طلبك' end, 'الصلاحية: ' || new.permission,
      '{}', null, new.requested_by, 'permission_grant', new.id::text, 'approvals', 'grant-decision:' || new.id::text);
  end if;
  return new;
end $$;
drop trigger if exists notify_permission_grant_ins on public.permission_grants;
create trigger notify_permission_grant_ins after insert on public.permission_grants for each row execute function public.trg_notify_permission_grant();
drop trigger if exists notify_permission_grant_upd on public.permission_grants;
create trigger notify_permission_grant_upd after update of status on public.permission_grants for each row execute function public.trg_notify_permission_grant();

create or replace function public.trg_notify_transfer_status() returns trigger language plpgsql security definer set search_path = public as $$
declare target_branch uuid; label text;
begin
  select branch_id into target_branch from public.locations where id = new.to_location;
  label := case new.status::text when 'approved' then 'تم اعتماد التحويل' when 'preparing' then 'التحويل قيد التجهيز' when 'in_transit' then 'تحويل في الطريق للاستلام'
    when 'partially_received' then 'استلام جزئي للتحويل' when 'completed' then 'اكتمل استلام التحويل' when 'cancelled' then 'أُلغي التحويل' else 'تغيّرت حالة التحويل' end;
  perform public.emit_notification(new.company_id, 'transfer.' || new.status::text,
    case when new.status::text in ('partially_received','cancelled') then 'warning' else 'info' end, label, 'مستند رقم ' || new.document_no,
    array['admin','stock_keeper','branch_manager'], target_branch, null, 'transfer', new.id::text, 'transfers', 'transfer:' || new.id::text || ':' || new.status::text);
  return new;
end $$;
drop trigger if exists notify_transfer_status on public.transfers;
create trigger notify_transfer_status after update of status on public.transfers
  for each row when (old.status is distinct from new.status) execute function public.trg_notify_transfer_status();

create or replace function public.trg_notify_red_attendance() returns trigger language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  select full_name into nm from public.profiles where id = new.employee_id;
  perform public.emit_notification(new.company_id, 'attendance.red', 'warning',
    case when new.event_type = 'clock_in' then 'تأخير في الحضور' else 'انصراف مبكر' end, coalesce(nm, 'موظف'),
    array['admin','branch_manager'], new.branch_id, null, 'attendance_event', new.id::text, 'attendance', 'att:' || new.id::text);
  return new;
end $$;
drop trigger if exists notify_red_attendance on public.attendance_events;
create trigger notify_red_attendance after insert on public.attendance_events
  for each row when (new.color = 'red' and new.event_type in ('clock_in','clock_out')) execute function public.trg_notify_red_attendance();

-- Periodic checks (call from the admin UI on load, or schedule with pg_cron). Idempotent per day via dedupe keys.
create or replace function public.run_system_checks()
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); r record; n integer := 0; cnt integer;
begin
  if c is null or public.current_app_role()::text not in ('super_admin','admin','stock_keeper','branch_manager') then raise exception 'FORBIDDEN'; end if;
  -- 1) low / empty stock per branch or online location (threshold: 2 units)
  for r in
    select l.id, l.name, l.branch_id,
           count(*) filter (where b.on_hand <= 0) as zero_cnt,
           count(*) filter (where b.on_hand between 1 and 2) as low_cnt
      from public.inventory_balances b join public.locations l on l.id = b.location_id
     where b.company_id = c and l.active and l.kind in ('branch','online')
     group by l.id, l.name, l.branch_id
    having count(*) filter (where b.on_hand <= 2) > 0
  loop
    if public.emit_notification(c, 'stock.low', case when r.zero_cnt > 0 then 'critical' else 'warning' end, 'تنبيه مخزون: ' || r.name,
         r.zero_cnt || ' صنف نافد و' || r.low_cnt || ' صنف منخفض (٢ قطعة أو أقل)', array['admin','stock_keeper','branch_manager'], r.branch_id, null,
         'location', r.id::text, 'stock', 'lowstock:' || r.id::text || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 2) devices that stopped syncing for more than 24 hours
  for r in select d.id, d.branch_id, d.last_seen_at from public.sync_devices d where d.company_id = c and d.active and d.last_seen_at is not null and d.last_seen_at < now() - interval '24 hours' loop
    if public.emit_notification(c, 'device.stale', 'warning', 'جهاز فرع لم يتزامن منذ أكثر من 24 ساعة', 'الجهاز ' || r.id,
         array['admin','branch_manager'], r.branch_id, null, 'sync_device', r.id, 'quotas', 'device:' || r.id || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 3) failed server backups in the last 2 days (only admins can read backup_runs)
  if public.current_app_role()::text in ('super_admin','admin') then
    for r in select br.id, left(coalesce(br.error, ''), 160) as err from public.backup_runs br where br.started_at > now() - interval '2 days' and lower(br.status) in ('failed','error') loop
      if public.emit_notification(c, 'backup.failed', 'critical', 'فشل نسخة احتياطية', r.err, array['admin'], null, null, 'backup_run', r.id::text, 'audit', 'backup:' || r.id::text) then n := n + 1; end if;
    end loop;
  end if;
  -- 4) online orders waiting for confirmation for more than 2 hours
  select count(*) into cnt from public.online_orders where company_id = c and status = 'pending' and created_at < now() - interval '2 hours';
  if cnt > 0 and public.emit_notification(c, 'order.stale', 'warning', 'طلبات إلكترونية لم تُراجع', cnt || ' طلب بانتظار التأكيد منذ أكثر من ساعتين', array['admin'], null, null, 'online_order', null, 'orders',
       'orders-pending:' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  -- 5) employees still clocked in after 14 hours (probably forgot to clock out)
  for r in
    select e.id, e.branch_id, p.full_name from (
      select distinct on (ev.employee_id) ev.id, ev.employee_id, ev.branch_id, ev.event_type, ev.occurred_at
        from public.attendance_events ev where ev.company_id = c and ev.event_type in ('clock_in','clock_out') order by ev.employee_id, ev.occurred_at desc) e
    join public.profiles p on p.id = e.employee_id
    where e.event_type = 'clock_in' and e.occurred_at < now() - interval '14 hours' and p.active
  loop
    if public.emit_notification(c, 'attendance.open', 'warning', 'حضور مفتوح بدون انصراف', r.full_name, array['admin','branch_manager'], r.branch_id, null, 'attendance_event', r.id::text, 'attendance', 'open:' || r.id::text) then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.run_system_checks() from public, anon;
grant execute on function public.run_system_checks() to authenticated;

-- =============================================================================================
-- C. Overview statistics computed in the database over the whole selected period (no 200-row samples)
-- =============================================================================================
create or replace function public.admin_overview_stats(p_from date, p_to date, p_branch uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch;
  f timestamptz; t timestamptz; is_admin boolean;
  s_total bigint; s_count integer; ret_total bigint; profit bigint; cov numeric; exp_total bigint;
  o_status jsonb := '{}'::jsonb; o_rev bigint := 0; o_paid bigint := 0; o_unpaid integer := 0;
  st_units bigint; st_out integer; st_low integer; pend_appr integer := 0; pend_sync integer;
  att_red integer; att_events integer; series jsonb; by_branch jsonb; top_models jsonb; customers_new integer;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  is_admin := r in ('super_admin','admin','accountant');
  if not is_admin then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  if b is not null and not exists (select 1 from public.branches where id = b and company_id = c) then raise exception 'INVALID_BRANCH'; end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';

  select count(*), coalesce(sum(total_minor), 0) into s_count, s_total from public.sales
   where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b);

  select coalesce(sum(rl.refund_minor), 0) into ret_total
    from public.returns rt join public.return_lines rl on rl.return_id = rt.id join public.sales s on s.id = rt.original_sale_id
   where s.company_id = c and rt.created_at >= f and rt.created_at < t and (b is null or rt.branch_id = b);

  -- Estimated gross profit = line revenue - line discount - quantity * model cost; coverage tells how many lines had a cost.
  select coalesce(sum(sl.quantity * sl.unit_price_minor - sl.discount_minor - sl.quantity * coalesce(m.cost_minor, 0)), 0),
         coalesce(round(100.0 * count(m.cost_minor) / nullif(count(*), 0), 1), 0)
    into profit, cov
    from public.sales s join public.sale_lines sl on sl.sale_id = s.id join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
   where s.company_id = c and not s.training and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b);

  select coalesce(sum(amount_minor), 0) into exp_total from public.expenses
   where company_id = c and created_at >= f and created_at < t and (b is null or branch_id = b);

  if b is null then
    select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) into o_status
      from (select status, count(*) as n from public.online_orders where company_id = c and created_at >= f and created_at < t group by status) x;
    select coalesce(sum(total_minor), 0) into o_rev from public.online_orders where company_id = c and created_at >= f and created_at < t and status <> 'cancelled';
    select coalesce(sum(total_minor), 0) into o_paid from public.online_orders where company_id = c and created_at >= f and created_at < t and payment_status = 'paid';
    select count(*) into o_unpaid from public.online_orders where company_id = c and status not in ('cancelled') and payment_status in ('unpaid','awaiting_verification') and created_at >= f and created_at < t;
  end if;

  select coalesce(sum(ib.on_hand), 0), count(*) filter (where ib.on_hand <= 0), count(*) filter (where ib.on_hand between 1 and 2)
    into st_units, st_out, st_low
    from public.inventory_balances ib join public.locations l on l.id = ib.location_id
   where ib.company_id = c and l.active and (b is null or l.branch_id = b);

  if r in ('super_admin','admin') then
    select count(*) into pend_appr from public.permission_grants where company_id = c and status = 'pending';
  end if;
  select count(*) into pend_sync from public.outbox where company_id = c and processed_at is null and (b is null or branch_id = b);

  select count(*) filter (where color = 'red'), count(*) into att_red, att_events from public.attendance_events
   where company_id = c and event_type in ('clock_in','clock_out')
     and occurred_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and (b is null or branch_id = b);

  select count(*) into customers_new from public.customers where company_id = c and created_at >= f and created_at < t;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by g.d), '[]'::jsonb) into series
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join (select (occurred_at at time zone 'Africa/Cairo')::date as d, sum(total_minor) as total, count(*) as cnt from public.sales
                where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b) group by 1) x on x.d = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('branch_id', br.id, 'name', br.name, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by coalesce(x.total, 0) desc), '[]'::jsonb) into by_branch
    from public.branches br
    left join (select branch_id, sum(total_minor) as total, count(*) as cnt from public.sales
                where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t group by branch_id) x on x.branch_id = br.id
   where br.company_id = c and br.active and (b is null or br.id = b);

  select coalesce(jsonb_agg(z order by (z->>'revenue')::bigint desc), '[]'::jsonb) into top_models from (
    select jsonb_build_object('model', m.name, 'code', m.code, 'qty', sum(sl.quantity), 'revenue', sum(sl.quantity * sl.unit_price_minor - sl.discount_minor)) as z
      from public.sales s join public.sale_lines sl on sl.sale_id = s.id join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
     where s.company_id = c and not s.training and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b)
     group by m.id, m.name, m.code order by sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) desc limit 5) q;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'sales', jsonb_build_object('total_minor', s_total, 'count', s_count, 'avg_ticket_minor', case when s_count > 0 then s_total / s_count else 0 end,
                                'returns_minor', ret_total, 'net_minor', s_total - ret_total),
    'profit', jsonb_build_object('estimated_minor', profit, 'cost_coverage_pct', cov),
    'expenses_minor', exp_total,
    'online', jsonb_build_object('by_status', o_status, 'revenue_minor', o_rev, 'paid_minor', o_paid, 'awaiting_payment', o_unpaid),
    'stock', jsonb_build_object('units', st_units, 'out_of_stock_rows', st_out, 'low_stock_rows', st_low),
    'pending', jsonb_build_object('approvals', pend_appr, 'sync', pend_sync),
    'attendance_today', jsonb_build_object('events', att_events, 'red', att_red),
    'customers_new', customers_new,
    'series', series, 'by_branch', by_branch, 'top_models', top_models);
end $$;
revoke all on function public.admin_overview_stats(date,date,uuid) from public, anon;
grant execute on function public.admin_overview_stats(date,date,uuid) to authenticated;

-- =============================================================================================
-- D. Attendance: scoped + dated rules, holidays, leaves & permissions, disputes, automatic absences, recalculation
-- =============================================================================================
alter table public.attendance_point_rules
  add column if not exists scope_kind text not null default 'company' check (scope_kind in ('company','branch','employee')),
  add column if not exists scope_id uuid,
  add column if not exists effective_from date,
  add column if not exists effective_to date;

create table if not exists public.attendance_holidays (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid references public.branches(id),
  holiday_date date not null,
  name text not null check (length(trim(name)) >= 2),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index if not exists attendance_holidays_company_uidx on public.attendance_holidays(company_id, holiday_date) where branch_id is null;
create unique index if not exists attendance_holidays_branch_uidx on public.attendance_holidays(company_id, holiday_date, branch_id) where branch_id is not null;

create table if not exists public.attendance_leaves (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid references public.branches(id),
  employee_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('leave','permission')),
  date_from date not null,
  date_to date not null,
  start_time time,
  end_time time,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reason text not null check (length(trim(reason)) >= 3),
  requested_by uuid references public.profiles(id),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now(),
  check (date_to >= date_from),
  check (kind = 'leave' or (start_time is not null and end_time is not null and end_time > start_time and date_to = date_from))
);
create index if not exists attendance_leaves_employee_idx on public.attendance_leaves(employee_id, date_from);

create table if not exists public.attendance_disputes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  branch_id uuid references public.branches(id),
  event_id uuid not null references public.attendance_events(id),
  employee_id uuid not null references public.profiles(id),
  reason text not null check (length(trim(reason)) >= 5),
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  points_delta numeric(8,2),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now()
);
create unique index if not exists attendance_disputes_one_pending on public.attendance_disputes(event_id) where status = 'pending';

alter table public.attendance_holidays enable row level security;
alter table public.attendance_leaves enable row level security;
alter table public.attendance_disputes enable row level security;
drop policy if exists attendance_holidays_read on public.attendance_holidays;
create policy attendance_holidays_read on public.attendance_holidays for select using (company_id = public.current_company_id());
drop policy if exists attendance_leaves_read on public.attendance_leaves;
create policy attendance_leaves_read on public.attendance_leaves for select using (
  company_id = public.current_company_id()
  and (employee_id = auth.uid() or public.current_app_role()::text in ('super_admin','admin','accountant')
       or branch_id = (select pr.branch_id from public.profiles pr where pr.id = auth.uid())));
drop policy if exists attendance_disputes_read on public.attendance_disputes;
create policy attendance_disputes_read on public.attendance_disputes for select using (
  company_id = public.current_company_id()
  and (employee_id = auth.uid() or public.current_app_role()::text in ('super_admin','admin','accountant')
       or branch_id = (select pr.branch_id from public.profiles pr where pr.id = auth.uid())));
revoke all on public.attendance_holidays, public.attendance_leaves, public.attendance_disputes from anon;
grant select on public.attendance_holidays, public.attendance_leaves, public.attendance_disputes to authenticated;

-- One rule selector for classifier, absences and recalculation. Most specific scope wins (employee > branch > company);
-- inside a scope the highest version wins, and an inactive latest version really switches the rule off.
create or replace function public.attendance_rule_for(p_company uuid, p_employee uuid, p_key text, p_date date)
returns table(rule_key text, color text, points numeric)
language sql stable security definer set search_path = public as $$
  select z.rule_key, z.color, z.points from (
    select r.rule_key, r.color, r.points, r.active
      from public.attendance_point_rules r
     where r.company_id = p_company and r.rule_key = p_key
       and (r.effective_from is null or r.effective_from <= p_date) and (r.effective_to is null or r.effective_to >= p_date)
       and (r.scope_kind = 'company'
            or (r.scope_kind = 'branch' and r.scope_id = (select pr.branch_id from public.profiles pr where pr.id = p_employee))
            or (r.scope_kind = 'employee' and r.scope_id = p_employee))
     order by case r.scope_kind when 'employee' then 3 when 'branch' then 2 else 1 end desc, r.version desc
     limit 1) z
  where z.active
$$;
revoke all on function public.attendance_rule_for(uuid,uuid,text,date) from public, anon;
grant execute on function public.attendance_rule_for(uuid,uuid,text,date) to authenticated;

create or replace function public.attendance_classify(p_company uuid, p_employee uuid, p_event_type text, p_at timestamptz)
returns table(rule_key text, color text, points numeric)
language plpgsql stable security definer set search_path = public as $$
declare s record; t time := (p_at at time zone 'Africa/Cairo')::time; d date := (p_at at time zone 'Africa/Cairo')::date; k text;
begin
  select sc.start_time, sc.end_time, sc.grace_minutes, sc.early_leave_grace_minutes into s
    from public.employee_weekly_schedule e join public.attendance_schedules sc on sc.id = e.schedule_id
   where e.employee_id = p_employee and e.weekday = extract(dow from p_at at time zone 'Africa/Cairo')::int and not e.off_day and sc.active
   limit 1;
  if p_event_type = 'clock_in' then
    k := case when s.start_time is null then 'clock_in_on_time'
              when t < s.start_time then 'clock_in_early'
              when t > s.start_time + make_interval(mins => s.grace_minutes) then 'clock_in_late'
              else 'clock_in_on_time' end;
    -- an approved permission that covers the shift start excuses lateness
    if k = 'clock_in_late' and exists (select 1 from public.attendance_leaves l where l.employee_id = p_employee and l.kind = 'permission' and l.status = 'approved'
         and l.date_from = d and l.start_time <= s.start_time and l.end_time >= t) then k := 'clock_in_on_time'; end if;
  elsif p_event_type = 'clock_out' then
    k := case when s.end_time is null then 'clock_out_on_time'
              when t < s.end_time - make_interval(mins => s.early_leave_grace_minutes) then 'clock_out_early'
              when t > s.end_time then 'clock_out_overtime'
              else 'clock_out_on_time' end;
    if k = 'clock_out_early' and exists (select 1 from public.attendance_leaves l where l.employee_id = p_employee and l.kind = 'permission' and l.status = 'approved'
         and l.date_from = d and l.start_time <= t and l.end_time >= s.end_time) then k := 'clock_out_on_time'; end if;
  else
    return;
  end if;
  return query select * from public.attendance_rule_for(p_company, p_employee, k, d);
end $$;
revoke all on function public.attendance_classify(uuid,uuid,text,timestamptz) from public, anon;
grant execute on function public.attendance_classify(uuid,uuid,text,timestamptz) to authenticated;

create or replace function public.save_attendance_rule_scoped(p_rule_key text, p_color text, p_points numeric, p_active boolean,
  p_scope_kind text default 'company', p_scope_id uuid default null, p_effective_from date default null, p_effective_to date default null)
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); v integer;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_rule_key not in ('clock_in_on_time','clock_in_early','clock_in_late','clock_out_on_time','clock_out_overtime','clock_out_early','absence') then raise exception 'UNKNOWN_RULE'; end if;
  if p_color not in ('green','blue','red','yellow','orange','grey') then raise exception 'INVALID_COLOR'; end if;
  if p_points < -50 or p_points > 50 then raise exception 'INVALID_POINTS'; end if;
  if p_scope_kind not in ('company','branch','employee') then raise exception 'INVALID_SCOPE'; end if;
  if p_scope_kind = 'company' then p_scope_id := null;
  elsif p_scope_kind = 'branch' and not exists (select 1 from public.branches where id = p_scope_id and company_id = c) then raise exception 'INVALID_SCOPE_TARGET';
  elsif p_scope_kind = 'employee' and not exists (select 1 from public.profiles where id = p_scope_id and company_id = c) then raise exception 'INVALID_SCOPE_TARGET'; end if;
  if p_effective_from is not null and p_effective_to is not null and p_effective_to < p_effective_from then raise exception 'INVALID_EFFECTIVE_RANGE'; end if;
  select coalesce(max(version), 0) + 1 into v from public.attendance_point_rules where company_id = c and rule_key = p_rule_key;
  insert into public.attendance_point_rules(company_id, rule_key, color, points, active, version, scope_kind, scope_id, effective_from, effective_to)
  values (c, p_rule_key, p_color, p_points, p_active, v, p_scope_kind, p_scope_id, p_effective_from, p_effective_to);
  perform public.write_audit('attendance.rule_changed', 'attendance_rule', p_rule_key, null,
    jsonb_build_object('color', p_color, 'points', p_points, 'active', p_active, 'version', v, 'scope', p_scope_kind, 'scope_id', p_scope_id, 'from', p_effective_from, 'to', p_effective_to));
  return v;
end $$;
revoke all on function public.save_attendance_rule_scoped(text,text,numeric,boolean,text,uuid,date,date) from public, anon;
grant execute on function public.save_attendance_rule_scoped(text,text,numeric,boolean,text,uuid,date,date) to authenticated;

create or replace function public.save_attendance_holiday(p_date date, p_name text, p_branch uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); v_id uuid;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_branch is not null and not exists (select 1 from public.branches where id = p_branch and company_id = c) then raise exception 'INVALID_BRANCH'; end if;
  insert into public.attendance_holidays(company_id, branch_id, holiday_date, name, created_by) values (c, p_branch, p_date, trim(p_name), auth.uid()) returning id into v_id;
  perform public.write_audit('attendance.holiday_added', 'attendance_holiday', v_id::text, null, jsonb_build_object('date', p_date, 'name', p_name, 'branch', p_branch), p_branch);
  return v_id;
exception when unique_violation then raise exception 'HOLIDAY_ALREADY_EXISTS';
end $$;
revoke all on function public.save_attendance_holiday(date,text,uuid) from public, anon;
grant execute on function public.save_attendance_holiday(date,text,uuid) to authenticated;

create or replace function public.delete_attendance_holiday(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare h public.attendance_holidays%rowtype;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select * into h from public.attendance_holidays where id = p_id and company_id = public.current_company_id();
  if not found then raise exception 'HOLIDAY_NOT_FOUND'; end if;
  delete from public.attendance_holidays where id = p_id;
  perform public.write_audit('attendance.holiday_removed', 'attendance_holiday', p_id::text, to_jsonb(h), null, h.branch_id);
end $$;
revoke all on function public.delete_attendance_holiday(uuid) from public, anon;
grant execute on function public.delete_attendance_holiday(uuid) to authenticated;

create or replace function public.request_attendance_leave(p_employee uuid, p_kind text, p_from date, p_to date, p_start time default null, p_end time default null, p_reason text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); br uuid; v_id uuid; me text := public.current_app_role()::text; nm text;
begin
  if c is null or me is null then raise exception 'FORBIDDEN'; end if;
  select branch_id, full_name into br, nm from public.profiles where id = p_employee and company_id = c and active;
  if not found then raise exception 'INVALID_EMPLOYEE'; end if;
  if p_employee <> auth.uid() and me not in ('super_admin','admin','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if me = 'branch_manager' and p_employee <> auth.uid() and br is distinct from (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_kind not in ('leave','permission') then raise exception 'INVALID_KIND'; end if;
  if p_from < (now() at time zone 'Africa/Cairo')::date - 7 and me not in ('super_admin','admin','branch_manager') then raise exception 'DATE_TOO_OLD'; end if;
  if exists (select 1 from public.attendance_leaves l where l.employee_id = p_employee and l.kind = p_kind and l.status in ('pending','approved') and l.date_from <= p_to and l.date_to >= p_from
             and (p_kind = 'leave' or (l.start_time < p_end and l.end_time > p_start))) then raise exception 'LEAVE_OVERLAP'; end if;
  insert into public.attendance_leaves(company_id, branch_id, employee_id, kind, date_from, date_to, start_time, end_time, reason, requested_by)
  values (c, br, p_employee, p_kind, p_from, p_to, p_start, p_end, coalesce(p_reason, ''), auth.uid()) returning id into v_id;
  perform public.emit_notification(c, 'leave.requested', 'info', case when p_kind = 'leave' then 'طلب إجازة جديد' else 'طلب إذن جديد' end, nm,
    array['admin','branch_manager'], br, null, 'attendance_leave', v_id::text, 'team_admin', 'leave:' || v_id::text);
  return v_id;
end $$;
revoke all on function public.request_attendance_leave(uuid,text,date,date,time,time,text) from public, anon;
grant execute on function public.request_attendance_leave(uuid,text,date,date,time,time,text) to authenticated;

create or replace function public.decide_attendance_leave(p_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare l public.attendance_leaves%rowtype;
begin
  if public.current_app_role()::text not in ('super_admin','admin','branch_manager') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select * into l from public.attendance_leaves where id = p_id and company_id = public.current_company_id() for update;
  if not found then raise exception 'LEAVE_NOT_FOUND'; end if;
  if l.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if l.employee_id = auth.uid() then raise exception 'CANNOT_DECIDE_OWN_REQUEST'; end if;
  if public.current_app_role()::text = 'branch_manager' and l.branch_id is distinct from (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if not p_approve and coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'REASON_REQUIRED'; end if;
  update public.attendance_leaves set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_reason = nullif(trim(p_reason), '') where id = p_id;
  perform public.write_audit('attendance.leave_decided', 'attendance_leave', p_id::text, jsonb_build_object('status', 'pending'), jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'reason', p_reason), l.branch_id);
  perform public.emit_notification(l.company_id, 'leave.decided', 'info', case when p_approve then 'تمت الموافقة على طلبك' else 'تم رفض طلبك' end, coalesce(p_reason, ''),
    '{}', null, l.employee_id, 'attendance_leave', p_id::text, 'attendance', 'leave-decision:' || p_id::text);
end $$;
revoke all on function public.decide_attendance_leave(uuid,boolean,text) from public, anon;
grant execute on function public.decide_attendance_leave(uuid,boolean,text) to authenticated;

create or replace function public.dispute_attendance(p_event uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.attendance_events%rowtype; v_id uuid;
begin
  select * into e from public.attendance_events where id = p_event and company_id = public.current_company_id();
  if not found or e.event_type not in ('clock_in','clock_out') then raise exception 'EVENT_NOT_FOUND'; end if;
  if e.employee_id <> auth.uid() and public.current_app_role()::text not in ('super_admin','admin','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if e.occurred_at < now() - interval '30 days' then raise exception 'DISPUTE_WINDOW_CLOSED'; end if;
  insert into public.attendance_disputes(company_id, branch_id, event_id, employee_id, reason) values (e.company_id, e.branch_id, e.id, e.employee_id, trim(p_reason)) returning id into v_id;
  perform public.emit_notification(e.company_id, 'attendance.dispute', 'warning', 'اعتراض على سجل حضور', left(trim(p_reason), 120), array['admin','branch_manager'], e.branch_id, null, 'attendance_dispute', v_id::text, 'team_admin', 'dispute:' || v_id::text);
  return v_id;
exception when unique_violation then raise exception 'DISPUTE_ALREADY_PENDING';
end $$;
revoke all on function public.dispute_attendance(uuid,text) from public, anon;
grant execute on function public.dispute_attendance(uuid,text) to authenticated;

create or replace function public.decide_attendance_dispute(p_id uuid, p_accept boolean, p_points_delta numeric default null, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.attendance_disputes%rowtype;
begin
  if public.current_app_role()::text not in ('super_admin','admin','branch_manager') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  select * into d from public.attendance_disputes where id = p_id and company_id = public.current_company_id() for update;
  if not found then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if d.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if d.employee_id = auth.uid() then raise exception 'CANNOT_DECIDE_OWN_REQUEST'; end if;
  if public.current_app_role()::text = 'branch_manager' and d.branch_id is distinct from (select pr.branch_id from public.profiles pr where pr.id = auth.uid()) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  if p_accept then
    if p_points_delta is null or p_points_delta = 0 then raise exception 'POINTS_DELTA_REQUIRED'; end if;
    perform public.correct_attendance(d.event_id, p_points_delta, 'اعتراض مقبول: ' || trim(p_reason), null);
  end if;
  update public.attendance_disputes set status = case when p_accept then 'accepted' else 'rejected' end, points_delta = case when p_accept then p_points_delta end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = trim(p_reason) where id = p_id;
  perform public.write_audit('attendance.dispute_decided', 'attendance_dispute', p_id::text, jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', case when p_accept then 'accepted' else 'rejected' end, 'points_delta', p_points_delta, 'reason', p_reason), d.branch_id);
  perform public.emit_notification(d.company_id, 'dispute.decided', 'info', case when p_accept then 'تم قبول اعتراضك' else 'تم رفض اعتراضك' end, trim(p_reason),
    '{}', null, d.employee_id, 'attendance_dispute', p_id::text, 'attendance', 'dispute-decision:' || p_id::text);
end $$;
revoke all on function public.decide_attendance_dispute(uuid,boolean,numeric,text) from public, anon;
grant execute on function public.decide_attendance_dispute(uuid,boolean,numeric,text) to authenticated;

-- Automatic absences for scheduled working days with no clock-in (holiday / approved leave => excused, no points).
-- Only employees who already have attendance history on or before the date are considered, so newly added staff are never back-filled.
create or replace function public.generate_attendance_absences(p_from date, p_to date, p_branch uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); n integer; today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if public.current_app_role()::text not in ('super_admin','admin','branch_manager') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if p_to >= today or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 62 then raise exception 'RANGE_TOO_LARGE'; end if;
  if public.current_app_role()::text = 'branch_manager' then p_branch := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  insert into public.attendance_absences(company_id, branch_id, employee_id, absence_date, kind, points, reason, created_by)
  select c, x.branch_id, x.employee_id, x.d, x.kind,
         case when x.kind = 'unexcused' then coalesce((select ar.points from public.attendance_rule_for(c, x.employee_id, 'absence', x.d) ar), 0) else 0 end,
         case x.kind when 'holiday' then 'عطلة رسمية (تلقائي)' when 'excused_leave' then 'إجازة معتمدة (تلقائي)' else 'غياب تلقائي: لا يوجد تسجيل حضور' end,
         auth.uid()
    from (
      select p.id as employee_id, p.branch_id, g.d::date as d,
             case when exists (select 1 from public.attendance_holidays h where h.company_id = c and h.holiday_date = g.d::date and (h.branch_id is null or h.branch_id = p.branch_id)) then 'holiday'
                  when exists (select 1 from public.attendance_leaves l where l.employee_id = p.id and l.kind = 'leave' and l.status = 'approved' and l.date_from <= g.d::date and l.date_to >= g.d::date) then 'excused_leave'
                  else 'unexcused' end as kind
        from public.profiles p
        cross join generate_series(p_from, p_to, interval '1 day') g(d)
       where p.company_id = c and p.active and p.role::text <> 'super_admin' and p.branch_id is not null and (p_branch is null or p.branch_id = p_branch)
         and exists (select 1 from public.employee_weekly_schedule ws join public.attendance_schedules sc on sc.id = ws.schedule_id
                      where ws.employee_id = p.id and ws.weekday = extract(dow from g.d)::int and not ws.off_day and sc.active)
         and exists (select 1 from public.attendance_events fe where fe.employee_id = p.id and fe.event_type in ('clock_in','clock_out') and (fe.occurred_at at time zone 'Africa/Cairo')::date <= g.d::date)
         and not exists (select 1 from public.attendance_events ev where ev.employee_id = p.id and ev.event_type = 'clock_in' and (ev.occurred_at at time zone 'Africa/Cairo')::date = g.d::date)
         and not exists (select 1 from public.attendance_month_closures mc where mc.company_id = c and mc.year = extract(year from g.d)::int and mc.month = extract(month from g.d)::int)
    ) x
  on conflict (employee_id, absence_date) do nothing;
  get diagnostics n = row_count;
  perform public.write_audit('attendance.absences_generated', 'attendance_absence', p_from::text || '..' || p_to::text, null, jsonb_build_object('inserted', n, 'branch', p_branch), p_branch);
  return n;
end $$;
revoke all on function public.generate_attendance_absences(date,date,uuid) from public, anon;
grant execute on function public.generate_attendance_absences(date,date,uuid) to authenticated;

-- Changing a rule never touches past results. Re-scoring a closed period is an explicit, reasoned, append-only action:
-- each difference becomes a correction row (old points stay untouched) and the run is audited.
create or replace function public.recalculate_attendance_period(p_from date, p_to date, p_reason text, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); e record; cur numeric; nw record; delta numeric; checked integer := 0; fixed integer := 0; skipped integer := 0; today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if public.current_app_role()::text not in ('super_admin','admin') or not public.has_permission('attendance.manage') then raise exception 'FORBIDDEN'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  if p_to >= today or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 62 then raise exception 'RANGE_TOO_LARGE'; end if;
  for e in select * from public.attendance_events ev
            where ev.company_id = c and ev.event_type in ('clock_in','clock_out') and ev.rule_key is not null
              and (ev.occurred_at at time zone 'Africa/Cairo')::date between p_from and p_to and (p_branch is null or ev.branch_id = p_branch)
            order by ev.occurred_at loop
    checked := checked + 1;
    if exists (select 1 from public.attendance_month_closures mc where mc.company_id = c
                and mc.year = extract(year from e.occurred_at at time zone 'Africa/Cairo')::int and mc.month = extract(month from e.occurred_at at time zone 'Africa/Cairo')::int) then
      skipped := skipped + 1; continue;
    end if;
    select e.points + coalesce(sum(co.points), 0) into cur from public.attendance_events co where co.corrects_event_id = e.id;
    select * into nw from public.attendance_classify(c, e.employee_id, e.event_type, e.occurred_at);
    delta := coalesce(nw.points, 0) - cur;
    if delta <> 0 then
      insert into public.attendance_events(company_id, branch_id, employee_id, device_id, event_type, occurred_at, clock_source, points, reason, corrects_event_id, color)
      values (e.company_id, e.branch_id, e.employee_id, 'admin-web', 'correction', e.occurred_at, 'admin-web', delta, 'إعادة احتساب: ' || trim(p_reason), e.id, 'grey');
      fixed := fixed + 1;
    end if;
  end loop;
  perform public.write_audit('attendance.recalculated', 'attendance_period', p_from::text || '..' || p_to::text, null,
    jsonb_build_object('reason', trim(p_reason), 'checked', checked, 'corrections', fixed, 'skipped_closed_months', skipped, 'branch', p_branch), p_branch);
  return jsonb_build_object('checked', checked, 'corrections', fixed, 'skipped_closed_months', skipped);
end $$;
revoke all on function public.recalculate_attendance_period(date,date,text,uuid) from public, anon;
grant execute on function public.recalculate_attendance_period(date,date,text,uuid) to authenticated;

notify pgrst, 'reload schema';
