-- 0039_notification_settings.sql
-- One switch per event type for the admin, on top of the notifications tables that
-- already exist. A missing row means "on", so nothing changes until he touches a switch,
-- and every current and future event type obeys the setting without editing each trigger.

create table if not exists public.notification_settings(
  company_id uuid not null references public.companies on delete cascade,
  event_kind text not null,
  enabled boolean not null default true,
  updated_by uuid references public.profiles,
  updated_at timestamptz not null default now(),
  primary key (company_id, event_kind)
);
alter table public.notification_settings enable row level security;
drop policy if exists notification_settings_read on public.notification_settings;
create policy notification_settings_read on public.notification_settings for select
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'));
revoke all on public.notification_settings from anon;
grant select on public.notification_settings to authenticated;

-- The catalogue is the list of switches the admin sees: one row per event family,
-- each matching its own kind and every kind that starts with it (transfer.created, transfer.approved...).
create or replace function public.notification_catalog()
returns table(kind text, group_ar text, label_ar text, hint_ar text, enabled boolean, sort_order integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  return query
    with cat(kind, group_ar, label_ar, hint_ar, sort_order) as (values
      ('transfer',      'المخزون والتحويلات', 'حركة التحويلات',        'تحويل جديد بين الفروع أو من المخزن، اعتماد، إرسال، استلام، رفض', 10),
      ('stock.low',     'المخزون والتحويلات', 'نقص المخزون',           'صنف خلص أو قرب يخلص في فرع أو في المخزن', 20),
      ('order.new',     'المبيعات والطلبات',  'طلب إلكتروني جديد',     'أي طلب جديد من المتجر الإلكتروني', 30),
      ('order.stale',   'المبيعات والطلبات',  'طلب متأخر',             'طلب قعد فترة طويلة من غير ما يتحرك', 40),
      ('approval',      'المبيعات والطلبات',  'طلبات الموافقة',        'طلب صلاحية أو موافقة من موظف، وقرار فيها', 50),
      ('attendance',    'الحضور',             'تأخير وانصراف مبكر',    'حضور متأخر، انصراف مبكر، وردية مفتوحة', 60),
      ('leave',         'الحضور',             'الإجازات',              'طلب إجازة وقرار فيه', 70),
      ('dispute',       'الحضور',             'نزاعات الحضور',         'اعتراض موظف على حضوره وقرار فيه', 80),
      ('shift.force_closed', 'الحضور',        'إغلاق وردية قسريًا',    'وردية كاشير اتقفلت بالقوة', 90),
      ('sync',          'النظام والأمان',     'مشاكل المزامنة',        'تعارض أو فشل في مزامنة فرع', 100),
      ('device.stale',  'النظام والأمان',     'جهاز فرع متوقف',        'جهاز فرع ما اتزامنش من فترة', 110),
      ('backup',        'النظام والأمان',     'النسخ الاحتياطي',       'فشل أو تأخر نسخة احتياطية', 120)
    )
    select cat.kind, cat.group_ar, cat.label_ar, cat.hint_ar,
           coalesce(s.enabled, true), cat.sort_order
      from cat
      left join public.notification_settings s
        on s.company_id = public.current_company_id() and s.event_kind = cat.kind
     order by cat.sort_order;
end $$;
grant execute on function public.notification_catalog() to authenticated;

create or replace function public.set_notification_setting(p_kind text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id();
begin
  if c is null or public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if p_kind is null or not exists (select 1 from public.notification_catalog() k where k.kind = p_kind) then
    raise exception 'UNKNOWN_EVENT';
  end if;
  insert into public.notification_settings(company_id, event_kind, enabled, updated_by)
  values (c, p_kind, coalesce(p_enabled, true), auth.uid())
  on conflict (company_id, event_kind) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
end $$;
grant execute on function public.set_notification_setting(text,boolean) to authenticated;

create or replace function public.emit_notification(p_company uuid, p_kind text, p_severity text, p_title text, p_body text, p_roles text[], p_branch uuid, p_user uuid, p_entity text, p_entity_id text, p_module text, p_dedupe text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  -- A switched-off event type produces no notification at all. No settings row means on.
  if exists (
    select 1 from public.notification_settings s
     where s.company_id = p_company and s.enabled = false
       and (s.event_kind = p_kind or p_kind like s.event_kind || '.%')
  ) then return false; end if;
  insert into public.notifications(company_id, recipient_user_id, recipient_roles, branch_id, kind, severity, title, body, entity, entity_id, link_module, dedupe_key)
  values (p_company, p_user, coalesce(p_roles, '{}'), p_branch, p_kind, coalesce(p_severity, 'info'), p_title, p_body, p_entity, p_entity_id, p_module, p_dedupe)
  on conflict (company_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.emit_notification(uuid,text,text,text,text,text[],uuid,uuid,text,text,text,text) from public, anon, authenticated;

-- A transfer used to notify only when its status changed. Any new transfer, branch to
-- branch or warehouse to branch, now notifies the admin when it is created.
create or replace function public.trg_notify_transfer_created() returns trigger language plpgsql security definer set search_path = public as $$
declare from_name text; to_name text; to_branch uuid;
begin
  select name into from_name from public.locations where id = new.from_location;
  select name, branch_id into to_name, to_branch from public.locations where id = new.to_location;
  perform public.emit_notification(new.company_id, 'transfer.created', 'info', 'تحويل مخزني جديد',
    coalesce(from_name,'؟') || ' ← ' || coalesce(to_name,'؟') || ' · مستند ' || new.document_no,
    array['admin','stock_keeper'], to_branch, null, 'transfer', new.id::text, 'transfers',
    'transfer:created:' || new.id::text);
  return new;
end $$;
drop trigger if exists notify_transfer_created on public.transfers;
create trigger notify_transfer_created after insert on public.transfers
  for each row execute function public.trg_notify_transfer_created();
