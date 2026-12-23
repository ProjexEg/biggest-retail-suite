-- 0021: editable role matrix, central sensitive-action registry (free / one-time grant / super-admin only),
-- governed settings registry, device registry RPCs, emergency feature switches and staff administration.
-- Every write goes through a SECURITY DEFINER RPC that re-checks the caller on the server; the browser UI is never trusted.

alter table public.companies add column if not exists is_demo boolean not null default false;

-- ---------------------------------------------------------------------------------------------
-- Audit helper
-- ---------------------------------------------------------------------------------------------
create or replace function public.write_audit(p_action text, p_entity text, p_entity_id text, p_before jsonb default null, p_after jsonb default null, p_branch uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, before_data, after_data)
  values (public.current_company_id(), auth.uid(), p_branch, p_action, p_entity, p_entity_id, p_before, p_after);
end $$;
revoke all on function public.write_audit(text,text,text,jsonb,jsonb,uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Role matrix (editable by the super admin only)
-- ---------------------------------------------------------------------------------------------
create table if not exists public.role_permissions (
  company_id uuid not null references public.companies(id) on delete cascade,
  role public.app_role not null,
  permission text not null check (permission ~ '^[a-z_]+\.[a-z_]+$'),
  allowed boolean not null default false,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, role, permission)
);
alter table public.role_permissions enable row level security;
drop policy if exists role_permissions_company_read on public.role_permissions;
create policy role_permissions_company_read on public.role_permissions for select using (company_id = public.current_company_id());
grant select on public.role_permissions to authenticated;

create or replace function public.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.current_app_role() is null then false
    when public.current_app_role() = 'super_admin' then true
    else coalesce((select rp.allowed from public.role_permissions rp
                   where rp.company_id = public.current_company_id() and rp.role = public.current_app_role() and rp.permission = p_permission), false)
  end
$$;
grant execute on function public.has_permission(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Sensitive-action registry: level decided by the super admin only
-- ---------------------------------------------------------------------------------------------
create table if not exists public.sensitive_actions (
  company_id uuid not null references public.companies(id) on delete cascade,
  action_key text not null check (action_key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  level text not null default 'grant_required' check (level in ('free','grant_required','super_admin')),
  description text not null default '',
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (company_id, action_key)
);
alter table public.sensitive_actions enable row level security;
drop policy if exists sensitive_actions_company_read on public.sensitive_actions;
create policy sensitive_actions_company_read on public.sensitive_actions for select using (company_id = public.current_company_id());
grant select on public.sensitive_actions to authenticated;

-- Enforces a sensitive action. Super admin always passes. Admin passes when the level is 'free', or when
-- the level is 'grant_required' and a valid approved one-time grant for this exact action is consumed.
create or replace function public.require_sensitive(p_action text, p_grant uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_role public.app_role := public.current_app_role(); v_level text;
begin
  if v_role is null then raise exception 'FORBIDDEN'; end if;
  if v_role = 'super_admin' then return; end if;
  select level into v_level from public.sensitive_actions where company_id = public.current_company_id() and action_key = p_action;
  v_level := coalesce(v_level, 'grant_required');
  if v_level = 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if v_role <> 'admin' then raise exception 'FORBIDDEN'; end if;
  if v_level = 'free' then return; end if;
  if p_grant is null or not public.consume_permission(p_grant, p_action, 'company') then raise exception 'GRANT_REQUIRED'; end if;
end $$;
revoke all on function public.require_sensitive(text,uuid) from public, anon;
grant execute on function public.require_sensitive(text,uuid) to authenticated;

create or replace function public.set_sensitive_action_level(p_action text, p_level text)
returns void language plpgsql security definer set search_path = public as $$
declare v_before text;
begin
  if public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_level not in ('free','grant_required','super_admin') then raise exception 'INVALID_LEVEL'; end if;
  select level into v_before from public.sensitive_actions where company_id = public.current_company_id() and action_key = p_action;
  if not found then raise exception 'UNKNOWN_ACTION'; end if;
  update public.sensitive_actions set level = p_level, updated_by = auth.uid(), updated_at = now()
   where company_id = public.current_company_id() and action_key = p_action;
  perform public.write_audit('sensitive_action.level_changed', 'sensitive_action', p_action, jsonb_build_object('level', v_before), jsonb_build_object('level', p_level));
end $$;
revoke all on function public.set_sensitive_action_level(text,text) from public, anon;
grant execute on function public.set_sensitive_action_level(text,text) to authenticated;

-- Grants must name a known sensitive action; super admin can also grant directly through decide_permission.
create or replace function public.request_permission(p_permission text, p_scope text, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if public.current_company_id() is null or coalesce(length(trim(p_reason)),0) < 8 then raise exception 'INVALID_PERMISSION_REQUEST'; end if;
  if public.current_app_role() is null or public.current_app_role() = 'cashier' then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.sensitive_actions where company_id = public.current_company_id() and action_key = p_permission)
     and p_permission <> 'settings.change' then
    raise exception 'UNKNOWN_SENSITIVE_ACTION';
  end if;
  -- One open request per requester and action at a time prevents flooding the super admin.
  if exists (select 1 from public.permission_grants where company_id = public.current_company_id() and requested_by = auth.uid()
             and permission = p_permission and status in ('pending','approved') and (expires_at is null or expires_at > now())) then
    raise exception 'REQUEST_ALREADY_OPEN';
  end if;
  insert into public.permission_grants(company_id, permission, scope, requested_by, status, remaining_uses, reason)
  values (public.current_company_id(), p_permission, coalesce(nullif(p_scope,''),'company'), auth.uid(), 'pending', 1, trim(p_reason)) returning id into gid;
  perform public.write_audit('permission.requested', 'permission_grant', gid::text, null, jsonb_build_object('permission', p_permission, 'reason', trim(p_reason)));
  return gid;
end $$;

create or replace function public.decide_permission(p_grant uuid, p_approve boolean, p_minutes integer default 30, p_uses integer default 1)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_minutes < 1 or p_minutes > 1440 or p_uses < 1 or p_uses > 10 then raise exception 'INVALID_GRANT'; end if;
  update public.permission_grants
     set status = case when p_approve then 'approved' else 'rejected' end, approved_by = auth.uid(),
         remaining_uses = case when p_approve then p_uses else 0 end,
         expires_at = case when p_approve then now() + make_interval(mins => p_minutes) else now() end
   where id = p_grant and company_id = public.current_company_id() and status = 'pending';
  if not found then raise exception 'REQUEST_NOT_PENDING'; end if;
  perform public.write_audit(case when p_approve then 'permission.approved' else 'permission.rejected' end, 'permission_grant', p_grant::text, null,
                             jsonb_build_object('minutes', p_minutes, 'uses', p_uses));
end $$;

-- Expire stale grants so the inbox and audit trail reflect reality.
create or replace function public.expire_permission_grants()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.permission_grants set status = 'expired'
   where status = 'approved' and expires_at <= now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.expire_permission_grants() from public, anon;
grant execute on function public.expire_permission_grants() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Role matrix editing
-- ---------------------------------------------------------------------------------------------
create or replace function public.set_role_permission(p_role public.app_role, p_permission text, p_allowed boolean, p_grant uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_before boolean;
begin
  perform public.require_sensitive('roles.manage', p_grant);
  if p_role = 'super_admin' then raise exception 'SUPER_ADMIN_IS_FIXED'; end if;
  if p_role = 'admin' and public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  select allowed into v_before from public.role_permissions where company_id = public.current_company_id() and role = p_role and permission = p_permission;
  if not found then raise exception 'UNKNOWN_PERMISSION'; end if;
  update public.role_permissions set allowed = p_allowed, updated_by = auth.uid(), updated_at = now()
   where company_id = public.current_company_id() and role = p_role and permission = p_permission;
  perform public.write_audit('role.permission_changed', 'role_permission', p_role::text || ':' || p_permission, jsonb_build_object('allowed', v_before), jsonb_build_object('allowed', p_allowed));
end $$;
revoke all on function public.set_role_permission(public.app_role,text,boolean,uuid) from public, anon;
grant execute on function public.set_role_permission(public.app_role,text,boolean,uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Staff administration
-- ---------------------------------------------------------------------------------------------
create or replace function public.update_staff_profile(p_user uuid, p_full_name text, p_role public.app_role, p_branch uuid, p_active boolean, p_grant uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_me public.app_role := public.current_app_role(); v_target public.profiles%rowtype; v_remaining integer;
begin
  if v_me not in ('super_admin','admin') or not public.has_permission('staff.manage') then raise exception 'FORBIDDEN'; end if;
  select * into v_target from public.profiles where id = p_user and company_id = public.current_company_id() for update;
  if not found then raise exception 'STAFF_NOT_FOUND'; end if;
  if p_user = auth.uid() and (p_role <> v_target.role or not p_active) then raise exception 'CANNOT_CHANGE_OWN_ROLE_OR_STATUS'; end if;
  if v_target.role = 'super_admin' and v_me <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_role = 'super_admin' and v_me <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if (p_role = 'admin' or v_target.role = 'admin') and p_role is distinct from v_target.role then perform public.require_sensitive('staff.admin_manage', p_grant); end if;
  if length(trim(coalesce(p_full_name,''))) < 2 then raise exception 'INVALID_NAME'; end if;
  if p_role not in ('super_admin','admin','accountant') and p_branch is null then raise exception 'BRANCH_REQUIRED'; end if;
  if p_branch is not null and not exists (select 1 from public.branches where id = p_branch and company_id = public.current_company_id()) then raise exception 'INVALID_BRANCH'; end if;
  if v_target.role = 'super_admin' and (p_role <> 'super_admin' or not p_active) then
    select count(*) into v_remaining from public.profiles where company_id = public.current_company_id() and role = 'super_admin' and active and id <> p_user;
    if v_remaining < 1 then raise exception 'LAST_SUPER_ADMIN'; end if;
  end if;
  update public.profiles set full_name = trim(p_full_name), role = p_role, branch_id = p_branch, active = p_active where id = p_user;
  perform public.write_audit('staff.updated', 'profile', p_user::text,
    jsonb_build_object('role', v_target.role, 'branch_id', v_target.branch_id, 'active', v_target.active, 'full_name', v_target.full_name),
    jsonb_build_object('role', p_role, 'branch_id', p_branch, 'active', p_active, 'full_name', trim(p_full_name)));
end $$;
revoke all on function public.update_staff_profile(uuid,text,public.app_role,uuid,boolean,uuid) from public, anon;
grant execute on function public.update_staff_profile(uuid,text,public.app_role,uuid,boolean,uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Governed settings registry (versioned, rollback creates a NEW version)
-- ---------------------------------------------------------------------------------------------
create table if not exists public.setting_definitions (
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null check (key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  label text not null,
  value_type text not null check (value_type in ('number','boolean','text','json')),
  min_value numeric,
  max_value numeric,
  default_value jsonb not null,
  primary key (company_id, key)
);
alter table public.setting_definitions enable row level security;
drop policy if exists setting_definitions_company_read on public.setting_definitions;
create policy setting_definitions_company_read on public.setting_definitions for select using (company_id = public.current_company_id());
grant select on public.setting_definitions to authenticated;

create or replace function public.get_setting(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(
    (select value from public.settings_versions where company_id = public.current_company_id() and key = p_key order by version desc limit 1),
    (select default_value from public.setting_definitions where company_id = public.current_company_id() and key = p_key))
$$;
grant execute on function public.get_setting(text) to authenticated;

create or replace function public.set_setting(p_key text, p_value jsonb, p_grant uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare d public.setting_definitions%rowtype; v_next integer; v_before jsonb; v_level text; v_num numeric;
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('settings.manage') then raise exception 'FORBIDDEN'; end if;
  select * into d from public.setting_definitions where company_id = public.current_company_id() and key = p_key;
  if not found then raise exception 'UNKNOWN_SETTING'; end if;
  if d.value_type = 'number' then
    if jsonb_typeof(p_value) <> 'number' then raise exception 'INVALID_SETTING_VALUE'; end if;
    v_num := (p_value #>> '{}')::numeric;
    if (d.min_value is not null and v_num < d.min_value) or (d.max_value is not null and v_num > d.max_value) then raise exception 'SETTING_OUT_OF_RANGE'; end if;
  elsif d.value_type = 'boolean' and jsonb_typeof(p_value) <> 'boolean' then raise exception 'INVALID_SETTING_VALUE';
  elsif d.value_type = 'text' and jsonb_typeof(p_value) <> 'string' then raise exception 'INVALID_SETTING_VALUE';
  end if;
  select coalesce(level, 'free') into v_level from public.sensitive_actions where company_id = public.current_company_id() and action_key = 'settings.' || p_key;
  v_level := coalesce(v_level, 'free');
  if v_level <> 'free' then perform public.require_sensitive('settings.' || p_key, p_grant); end if;
  select value, version into v_before, v_next from public.settings_versions where company_id = public.current_company_id() and key = p_key order by version desc limit 1;
  v_next := coalesce(v_next, 0) + 1;
  insert into public.settings_versions(company_id, key, value, version, change_level, created_by)
  values (public.current_company_id(), p_key, p_value, v_next, v_level, auth.uid());
  perform public.write_audit('setting.changed', 'setting', p_key, jsonb_build_object('value', v_before), jsonb_build_object('value', p_value, 'version', v_next));
  return v_next;
end $$;
revoke all on function public.set_setting(text,jsonb,uuid) from public, anon;
grant execute on function public.set_setting(text,jsonb,uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Store inventory policy (section 4.12): changing the mode is a sensitive action.
-- ---------------------------------------------------------------------------------------------
create or replace function public.set_inventory_policy(p_mode integer, p_included uuid[], p_safety integer, p_hide boolean, p_preorder boolean, p_grant uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v_before public.inventory_policy%rowtype; v_version integer; v_loc uuid; v_exists boolean;
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('settings.manage') then raise exception 'FORBIDDEN'; end if;
  perform public.require_sensitive('inventory.policy_change', p_grant);
  if p_mode not between 1 and 4 then raise exception 'INVALID_MODE'; end if;
  if p_safety < 0 or p_safety > 50 then raise exception 'INVALID_SAFETY_STOCK'; end if;
  select * into v_before from public.inventory_policy where company_id = public.current_company_id() for update;
  v_exists := found;
  if p_mode in (2,4) and coalesce(array_length(p_included,1),0) = 0 then raise exception 'LOCATIONS_REQUIRED'; end if;
  if p_mode = 4 and array_length(p_included,1) <> 1 then raise exception 'SINGLE_LOCATION_REQUIRED'; end if;
  foreach v_loc in array coalesce(p_included, '{}'::uuid[]) loop
    if not exists (select 1 from public.locations where id = v_loc and company_id = public.current_company_id() and active) then raise exception 'INVALID_LOCATION'; end if;
  end loop;
  if not v_exists then
    insert into public.inventory_policy(company_id, mode, included_locations, safety_stock, hide_unavailable, allow_preorder, version)
    values (public.current_company_id(), p_mode, coalesce(p_included,'{}'), p_safety, p_hide, p_preorder, 1) returning version into v_version;
  else
    update public.inventory_policy set mode = p_mode, included_locations = coalesce(p_included,'{}'), safety_stock = p_safety,
           hide_unavailable = p_hide, allow_preorder = p_preorder, version = version + 1
     where company_id = public.current_company_id() returning version into v_version;
  end if;
  perform public.write_audit('inventory.policy_changed', 'inventory_policy', public.current_company_id()::text, to_jsonb(v_before),
    jsonb_build_object('mode', p_mode, 'included', p_included, 'safety', p_safety, 'hide', p_hide, 'preorder', p_preorder));
  return v_version;
end $$;
revoke all on function public.set_inventory_policy(integer,uuid[],integer,boolean,boolean,uuid) from public, anon;
grant execute on function public.set_inventory_policy(integer,uuid[],integer,boolean,boolean,uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Emergency switches (feature flags) and device registry
-- ---------------------------------------------------------------------------------------------
create or replace function public.set_feature_flag(p_key text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_before boolean;
begin
  if public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  select enabled into v_before from public.feature_flags where company_id = public.current_company_id() and key = p_key;
  if not found then raise exception 'UNKNOWN_FEATURE'; end if;
  update public.feature_flags set enabled = p_enabled, version = version + 1, updated_at = now()
   where company_id = public.current_company_id() and key = p_key;
  perform public.write_audit('feature.toggled', 'feature_flag', p_key, jsonb_build_object('enabled', v_before), jsonb_build_object('enabled', p_enabled));
end $$;
revoke all on function public.set_feature_flag(text,boolean) from public, anon;
grant execute on function public.set_feature_flag(text,boolean) to authenticated;

create or replace function public.register_sync_device(p_device_id text, p_branch uuid, p_token_hash text, p_grant uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('devices.manage') then raise exception 'FORBIDDEN'; end if;
  perform public.require_sensitive('device.register', p_grant);
  if p_device_id !~ '^[A-Za-z0-9._-]{4,60}$' then raise exception 'INVALID_DEVICE_ID'; end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_TOKEN_HASH'; end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = public.current_company_id() and active) then raise exception 'INVALID_BRANCH'; end if;
  insert into public.sync_devices(id, company_id, branch_id, token_hash, active) values (p_device_id, public.current_company_id(), p_branch, p_token_hash, true)
  on conflict (id) do update set token_hash = excluded.token_hash, active = true, branch_id = excluded.branch_id
    where public.sync_devices.company_id = public.current_company_id();
  perform public.write_audit('device.registered', 'sync_device', p_device_id, null, jsonb_build_object('branch_id', p_branch), p_branch);
end $$;
revoke all on function public.register_sync_device(text,uuid,text,uuid) from public, anon;
grant execute on function public.register_sync_device(text,uuid,text,uuid) to authenticated;

create or replace function public.revoke_sync_device(p_device_id text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('devices.manage') then raise exception 'FORBIDDEN'; end if;
  update public.sync_devices set active = false where id = p_device_id and company_id = public.current_company_id();
  if not found then raise exception 'DEVICE_NOT_FOUND'; end if;
  perform public.write_audit('device.revoked', 'sync_device', p_device_id);
end $$;
revoke all on function public.revoke_sync_device(text) from public, anon;
grant execute on function public.revoke_sync_device(text) to authenticated;

-- Device list for the admin UI WITHOUT the token hash.
create or replace view public.sync_devices_safe with (security_invoker = true) as
  select id, company_id, branch_id, last_cursor, last_seen_at, active from public.sync_devices;
grant select on public.sync_devices_safe to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Defaults per company (idempotent). Called below for every existing company and by seed scripts for new ones.
-- ---------------------------------------------------------------------------------------------
create or replace function public.seed_company_governance(p_company uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.app_role; perm text; rec record;
begin
  for rec in select * from (values
    ('catalog.manage','super_admin,admin,stock_keeper'),
    ('stock.intake','super_admin,admin,stock_keeper'),
    ('stock.adjust','super_admin,admin,stock_keeper'),
    ('stock.transfer','super_admin,admin,stock_keeper,branch_manager'),
    ('sales.view','super_admin,admin,branch_manager,accountant'),
    ('sales.return','super_admin,admin,branch_manager,cashier'),
    ('customers.manage','super_admin,admin,branch_manager,cashier'),
    ('customers.export','super_admin'),
    ('attendance.manage','super_admin,admin,branch_manager'),
    ('attendance.view_all','super_admin,admin,accountant'),
    ('finance.manage','super_admin,admin,accountant'),
    ('reports.view','super_admin,admin,branch_manager,accountant'),
    ('staff.manage','super_admin,admin'),
    ('settings.manage','super_admin,admin'),
    ('storefront.manage','super_admin,admin'),
    ('devices.manage','super_admin,admin'),
    ('orders.manage','super_admin,admin,branch_manager'),
    ('audit.view','super_admin,admin,accountant')
  ) as t(permission, roles)
  loop
    foreach r in array enum_range(null::public.app_role) loop
      continue when r::text in ('cashier','accountant');
      -- cashier and accountant are retired roles: they are not in the matrix any more, so the seed writes no
      -- rows for them. A row here would hand a retired role a permission nobody can see and nobody can take back.
      insert into public.role_permissions(company_id, role, permission, allowed)
      values (p_company, r, rec.permission, r::text = any(string_to_array(rec.roles, ',')))
      on conflict do nothing;
    end loop;
  end loop;

  insert into public.sensitive_actions(company_id, action_key, level, description) values
    (p_company, 'inventory.policy_change', 'grant_required', 'تغيير وضع مخزون المتجر الإلكتروني'),
    (p_company, 'code.template.structure', 'grant_required', 'تغيير بنية قالب الأكواد بعد وجود أكواد مستخدمة'),
    (p_company, 'roles.manage', 'super_admin', 'تعديل مصفوفة الأدوار والصلاحيات'),
    (p_company, 'staff.admin_manage', 'super_admin', 'إضافة مدير نظام أو تغيير صلاحياته'),
    (p_company, 'device.register', 'grant_required', 'تسجيل جهاز فرع جديد'),
    (p_company, 'attendance.edit_closed_month', 'grant_required', 'تعديل الحضور بعد إغلاق الشهر'),
    (p_company, 'invoice.template_change', 'grant_required', 'تغيير قالب الفاتورة والحقول الضريبية'),
    (p_company, 'price.change_large', 'grant_required', 'تغيير سعر أو خصم فوق الحد المسموح'),
    (p_company, 'record.delete', 'super_admin', 'حذف أي سجل أو تعديل فاتورة مرحّلة'),
    (p_company, 'backup.restore', 'super_admin', 'استعادة نسخة احتياطية'),
    (p_company, 'settings.attendance.accumulation', 'grant_required', 'تغيير طريقة تجميع نقاط الحضور'),
    (p_company, 'settings.pos.max_discount_percent', 'grant_required', 'تغيير الحد الأقصى لخصم الكاشير'),
    (p_company, 'settings.returns.window_days', 'grant_required', 'تغيير مدة الاسترجاع')
  on conflict do nothing;

  insert into public.setting_definitions(company_id, key, label, value_type, min_value, max_value, default_value) values
    (p_company, 'attendance.accumulation', 'تجميع نقاط الحضور (monthly أو cumulative)', 'text', null, null, '"monthly"'),
    (p_company, 'attendance.warning_threshold', 'حد النقاط الذي يظهر عنده تنبيه', 'number', -100, 0, '-4'),
    (p_company, 'attendance.report_threshold', 'حد النقاط الذي يُرفع عنده تقرير للإدارة', 'number', -100, 0, '-8'),
    (p_company, 'attendance.auto_payroll_deduction', 'خصم تلقائي من الراتب (غير مفعل افتراضيًا)', 'boolean', null, null, 'false'),
    (p_company, 'pos.max_discount_percent', 'الحد الأقصى لخصم الكاشير %', 'number', 0, 100, '10'),
    (p_company, 'pos.offline_max_quantity', 'الحد الأقصى للكمية المباعة دون اتصال لكل صنف', 'number', 0, 1000, '5'),
    (p_company, 'returns.window_days', 'مدة الاسترجاع بالأيام', 'number', 0, 365, '14'),
    (p_company, 'returns.max_reprints', 'عدد مرات إعادة طباعة الفاتورة', 'number', 0, 20, '3'),
    (p_company, 'stock.low_threshold', 'حد التنبيه للمخزون المنخفض', 'number', 0, 1000, '3'),
    (p_company, 'store.reservation_minutes', 'مدة حجز طلب المتجر بالدقائق', 'number', 5, 10080, '120'),
    (p_company, 'customers.cashier_sees_full_phone', 'إظهار رقم العميل كاملًا للكاشير', 'boolean', null, null, 'false')
  on conflict do nothing;

  insert into public.feature_flags(company_id, key, enabled, config) values
    (p_company, 'pos', true, '{}'), (p_company, 'inventory', true, '{}'), (p_company, 'transfers', true, '{}'),
    (p_company, 'attendance', true, '{}'), (p_company, 'online_store', true, '{}'), (p_company, 'coupons', false, '{}'),
    (p_company, 'loyalty', false, '{}'), (p_company, 'gift_cards', false, '{}'), (p_company, 'credit_sales', false, '{}'),
    (p_company, 'eta_connector', false, '{}'), (p_company, 'training_mode', true, '{}')
  on conflict do nothing;
end $$;
revoke all on function public.seed_company_governance(uuid) from public, anon, authenticated;

do $$ declare c record; begin
  for c in select id from public.companies loop perform public.seed_company_governance(c.id); end loop;
end $$;

-- Make the legacy one-time grant check use the same registry key naming.
comment on function public.require_sensitive(text,uuid) is 'Central enforcement of 4.10: free / one-time grant / super admin only.';
