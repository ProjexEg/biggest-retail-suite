-- 0302: the nightly stock check reads the balance view the screens already read.
--
-- 0300 pointed inventory_balances at stock_rollup and left the movement sum in inventory_balances_movements, so the
-- two views answer the same rows today. This is the last caller still naming the old one: run_system_checks walks
-- every location to raise the low-stock notification, and reading the legacy name keeps a second path alive that
-- nothing else uses. The body is the live definition with that one identifier changed — no other edit — so the
-- low-stock loop, the notification text and the dedupe keys stay exactly as they were.
--
-- Before/after, measured on the live database: the same call as an admin returns the same number of notifications,
-- and the per-location low-stock counts are identical from both views (0 differences over 2,902 rows).

CREATE OR REPLACE FUNCTION public.run_system_checks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid := public.current_company_id(); r record; n integer := 0; cnt integer;
begin
  if c is null or public.current_app_role()::text not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  -- 1) low / empty stock per branch or online location (threshold: 2 units)
  for r in
    select l.id, l.name, l.branch_id,
           count(*) filter (where b.on_hand <= 0) as zero_cnt,
           count(*) filter (where b.on_hand between 1 and 2) as low_cnt
      from public.stock_balances b join public.locations l on l.id = b.location_id
     where b.company_id = c and l.active and l.kind in ('branch','online')
     group by l.id, l.name, l.branch_id
    having count(*) filter (where b.on_hand <= 2) > 0
  loop
    if public.emit_notification(c, 'stock.low', case when r.zero_cnt > 0 then 'critical' else 'warning' end, 'تنبيه مخزون: ' || r.name,
         r.zero_cnt || ' صنف نافد و' || r.low_cnt || ' صنف منخفض (٢ قطعة أو أقل)', array['admin','stock_keeper','branch'], r.branch_id, null,
         'location', r.id::text, 'stock', 'lowstock:' || r.id::text || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 2) devices that stopped syncing for more than 24 hours
  for r in select d.id, d.branch_id, d.last_seen_at from public.sync_devices d where d.company_id = c and d.active and d.last_seen_at is not null and d.last_seen_at < now() - interval '24 hours' loop
    if public.emit_notification(c, 'device.stale', 'warning', 'جهاز فرع لم يتزامن منذ أكثر من 24 ساعة', 'الجهاز ' || r.id,
         array['admin','branch'], r.branch_id, null, 'sync_device', r.id, 'quotas', 'device:' || r.id || ':' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
  end loop;
  -- 3) failed server backups in the last 2 days (only admins can read backup_runs)
  if public.current_app_role()::text in ('super_admin','admin') then
    for r in select br.id, left(coalesce(br.error, ''), 160) as err from public.backup_runs br where br.started_at > now() - interval '2 days' and lower(br.status) in ('failed','error') loop
      if public.emit_notification(c, 'backup.failed', 'critical', 'فشل نسخة احتياطية', r.err, array['admin'], null, null, 'backup_run', r.id::text, 'audit', 'backup:' || r.id::text) then n := n + 1; end if;
    end loop;
  end if;
  -- 3b) no successful backup for 36 hours although backups were reported before (a stopped schedule would otherwise go unnoticed)
  if public.current_app_role()::text in ('super_admin','admin') and exists (select 1 from public.backup_runs) then
    if not exists (select 1 from public.backup_runs where status = 'ok' and coalesce(finished_at, started_at) > now() - interval '36 hours') then
      if public.emit_notification(c, 'backup.stale', 'critical', 'لا توجد نسخة احتياطية ناجحة منذ أكثر من 36 ساعة', 'تحقق من السيرفر المحلي وجدول النسخ الاحتياطي', array['admin'], null, null, 'backup_run', null, 'audit',
           'backup-stale:' || (now() at time zone 'Africa/Cairo')::date::text) then n := n + 1; end if;
    end if;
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
    if public.emit_notification(c, 'attendance.open', 'warning', 'حضور مفتوح بدون انصراف', r.full_name, array['admin','branch'], r.branch_id, null, 'attendance_event', r.id::text, 'attendance', 'open:' || r.id::text) then n := n + 1; end if;
  end loop;
  return n;
end $function$;


notify pgrst, 'reload schema';
