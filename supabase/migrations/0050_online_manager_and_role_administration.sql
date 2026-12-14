-- 0050: the online manager role, and self-service role administration for admins.
--
-- Two things in one migration because they touch the same tables:
--  1. A new stored role, online_manager (مسؤول الأونلاين): company-wide, store and online orders only.
--     The stored value is new, so no existing policy expression changes meaning; where a policy lists
--     roles explicitly (customers, storefront editing) the new role is added on purpose and nowhere else.
--  2. Admins can now create, edit and delete custom roles and assign them to users, without a one-time
--     grant from a super admin. Every guard is enforced here in the database, not in the screen:
--     a grantor may only grant permissions he holds himself, nobody edits the super_admin row, an admin
--     cannot touch an admin, nobody changes his own role, and the last active super admin is protected.

-- 1) Online manager permission set. Every key gets a row so the matrix shows the whole row for the role.
insert into public.role_permissions (company_id, role, permission, allowed)
select c.id, 'online_manager'::public.app_role, k.key,
       k.key in ('orders.manage','orders.verify_payment','storefront.manage','reports.view')
  from public.companies c
  cross join (select distinct permission as key from public.role_permissions) k
 where not exists (
   select 1 from public.role_permissions rp
    where rp.company_id = c.id and rp.role = 'online_manager'::public.app_role and rp.permission = k.key
 );

-- 2) The online orders screen joins the customer record. Without this the order rows lose the customer.
drop policy if exists company_isolation_customers on public.customers;
create policy company_isolation_customers on public.customers for all
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() = any (array['super_admin','admin','accountant','stock_keeper','online_manager']::public.app_role[])
      or exists (select 1 from public.sales s where s.customer_id = customers.id and s.branch_id = (select branch_id from public.profiles where id = auth.uid()))
    )
  );

-- 3) Store editing is permission-driven rather than role-driven, so the online manager inherits it from
--    storefront.manage and the admin keeps exactly the behaviour it has today.
create or replace function public.can_edit_storefront_setting_for(p_user uuid, p_company uuid, p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user and p.company_id = p_company and p.active
      and (
        p.role = 'super_admin'
        or (coalesce((select rp.allowed from public.role_permissions rp
                       where rp.company_id = p_company and rp.role = p.role and rp.permission = 'storefront.manage'), false)
            and coalesce((select sa.level from public.sensitive_actions sa
                           where sa.company_id = p_company and sa.action_key = 'storefront.' || p_key), 'grant_required') = 'free')
        or exists (select 1 from public.storefront_edit_grants g
                   where g.company_id = p_company and g.profile_id = p.id and g.setting_key = p_key
                     and g.revoked_at is null and g.expires_at > now())
      )
  )
$$;

-- 4) Role administration is self-service for admins. The sensitive-action list still exists for the
--    actions that can cost money or lose data; managing roles is not one of them.
update public.sensitive_actions set level = 'free', description = 'تعديل مصفوفة الأدوار والصلاحيات'
 where action_key = 'roles.manage';

-- 5) What the signed-in person may grant: the permissions his own role holds, plus his custom role.
create or replace function public.caller_permissions() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.permission), '{}'::text[])
  from (
    select rp.permission from public.role_permissions rp
     where rp.company_id = public.current_company_id() and rp.role = public.current_app_role() and rp.allowed
    union
    select s.permission from public.role_permission_sets s
     join public.profiles p on p.custom_role_id = s.role_id
     where p.id = auth.uid() and s.allowed
  ) x;
$$;

/** Rejects a permission list the caller does not hold himself. Super admin may grant anything. */
create or replace function public.assert_grantable(p_permissions text[]) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_bad text; v_me public.app_role := public.current_app_role();
begin
  if v_me = 'super_admin' then return; end if;
  select k into v_bad from unnest(coalesce(p_permissions, '{}'::text[])) k
   where k like 'server.%'
      or not exists (select 1 from public.role_permissions rp
                      where rp.company_id = public.current_company_id() and rp.permission = k)
      or not (k = any (public.caller_permissions()))
   limit 1;
  if v_bad is not null then raise exception 'CANNOT_GRANT_UNHELD_PERMISSION:%', v_bad; end if;
end $$;

-- 6) Custom roles: create, edit the permission set, delete.
create or replace function public.create_custom_role(p_key text, p_name_ar text, p_branch_scoped boolean, p_permissions text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_key text := lower(trim(coalesce(p_key,''))); v_name text := trim(coalesce(p_name_ar,'')); v_id uuid;
begin
  perform public.require_sensitive('roles.manage');
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if v_key !~ '^[a-z][a-z0-9_]{2,29}$' then raise exception 'INVALID_ROLE_KEY'; end if;
  if length(v_name) < 3 then raise exception 'INVALID_ROLE_NAME'; end if;
  if coalesce(array_length(p_permissions, 1), 0) = 0 then raise exception 'EMPTY_PERMISSION_SET'; end if;
  perform public.assert_grantable(p_permissions);
  if exists (select 1 from public.roles where company_id = public.current_company_id() and key = v_key) then
    raise exception 'ROLE_KEY_EXISTS';
  end if;
  insert into public.roles (company_id, key, name_ar, branch_scoped, active, created_by)
  values (public.current_company_id(), v_key, v_name, coalesce(p_branch_scoped, true), true, auth.uid())
  returning id into v_id;
  insert into public.role_permission_sets (role_id, permission, allowed)
  select v_id, k, true from (select distinct unnest(p_permissions) as k) s;
  perform public.write_audit('role.created', 'role', v_id::text, '{}'::jsonb,
    jsonb_build_object('key', v_key, 'name_ar', v_name, 'branch_scoped', coalesce(p_branch_scoped, true), 'permissions', to_jsonb(p_permissions)));
  return v_id;
end $$;

create or replace function public.set_custom_role_permissions(p_role uuid, p_permissions text[])
returns void language plpgsql security definer set search_path = public as $$
declare v_before text[];
begin
  perform public.require_sensitive('roles.manage');
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.roles where id = p_role and company_id = public.current_company_id()) then
    raise exception 'ROLE_NOT_FOUND';
  end if;
  if coalesce(array_length(p_permissions, 1), 0) = 0 then raise exception 'EMPTY_PERMISSION_SET'; end if;
  perform public.assert_grantable(p_permissions);
  select coalesce(array_agg(permission order by permission), '{}'::text[]) into v_before
    from public.role_permission_sets where role_id = p_role and allowed;
  delete from public.role_permission_sets where role_id = p_role;
  insert into public.role_permission_sets (role_id, permission, allowed)
  select p_role, k, true from (select distinct unnest(p_permissions) as k) s;
  perform public.write_audit('role.permissions_changed', 'role', p_role::text,
    jsonb_build_object('permissions', to_jsonb(v_before)), jsonb_build_object('permissions', to_jsonb(p_permissions)));
end $$;

create or replace function public.delete_custom_role(p_role uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_role public.roles%rowtype; v_used integer; v_perms text[];
begin
  perform public.require_sensitive('roles.manage');
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into v_role from public.roles where id = p_role and company_id = public.current_company_id();
  if not found then raise exception 'ROLE_NOT_FOUND'; end if;
  select count(*) into v_used from public.profiles where custom_role_id = p_role;
  if v_used > 0 then raise exception 'ROLE_IN_USE'; end if;
  select coalesce(array_agg(permission order by permission), '{}'::text[]) into v_perms
    from public.role_permission_sets where role_id = p_role and allowed;
  perform public.write_audit('role.deleted', 'role', p_role::text,
    jsonb_build_object('key', v_role.key, 'name_ar', v_role.name_ar, 'permissions', to_jsonb(v_perms)), '{}'::jsonb);
  delete from public.roles where id = p_role;
end $$;

-- 7) Assign or clear a custom role on a user. Same authority as changing a core role.
create or replace function public.assign_custom_role(p_user uuid, p_role uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_target public.profiles%rowtype; v_before uuid; v_perms text[];
begin
  perform public.require_sensitive('roles.manage');
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into v_target from public.profiles where id = p_user and company_id = public.current_company_id() for update;
  if not found then raise exception 'STAFF_NOT_FOUND'; end if;
  if p_user = auth.uid() then raise exception 'CANNOT_CHANGE_OWN_ROLE'; end if;
  if p_role is not null then
    if not exists (select 1 from public.roles where id = p_role and company_id = public.current_company_id() and active) then
      raise exception 'ROLE_NOT_FOUND';
    end if;
    select coalesce(array_agg(permission order by permission), '{}'::text[]) into v_perms
      from public.role_permission_sets where role_id = p_role and allowed;
    perform public.assert_grantable(v_perms);
  end if;
  if public.current_app_role() <> 'super_admin' and v_target.role in ('super_admin','admin') then
    raise exception 'SUPER_ADMIN_REQUIRED';
  end if;
  v_before := v_target.custom_role_id;
  update public.profiles set custom_role_id = p_role where id = p_user;
  perform public.write_audit('staff.custom_role_changed', 'profile', p_user::text,
    jsonb_build_object('custom_role_id', v_before), jsonb_build_object('custom_role_id', p_role));
end $$;

-- 8) Editing a core role matrix: an admin may only switch on a permission he holds himself.
create or replace function public.set_role_permission(p_role public.app_role, p_permission text, p_allowed boolean, p_grant uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_before boolean;
begin
  perform public.require_sensitive('roles.manage', p_grant);
  if p_role = 'super_admin' then raise exception 'SUPER_ADMIN_IS_FIXED'; end if;
  if p_role = 'admin' and public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_allowed and public.current_app_role() <> 'super_admin' then
    perform public.assert_grantable(array[p_permission]);
  end if;
  select allowed into v_before from public.role_permissions where company_id = public.current_company_id() and role = p_role and permission = p_permission;
  if not found then raise exception 'UNKNOWN_PERMISSION'; end if;
  update public.role_permissions set allowed = p_allowed, updated_by = auth.uid(), updated_at = now()
   where company_id = public.current_company_id() and role = p_role and permission = p_permission;
  perform public.write_audit('role.permission_changed', 'role_permission', p_role::text || ':' || p_permission, jsonb_build_object('allowed', v_before), jsonb_build_object('allowed', p_allowed));
end $$;

-- 9) The online manager is company-wide, like an admin: a staff row for it needs no branch.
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
  if v_target.role = 'server_operator' and v_me <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_role = 'server_operator' then raise exception 'SERVER_OPERATOR_MANAGED_SEPARATELY'; end if;
  if (p_role = 'admin' or v_target.role = 'admin') and p_role is distinct from v_target.role then perform public.require_sensitive('staff.admin_manage', p_grant); end if;
  if length(trim(coalesce(p_full_name,''))) < 2 then raise exception 'INVALID_NAME'; end if;
  if p_role not in ('super_admin','admin','accountant','online_manager') and p_branch is null then raise exception 'BRANCH_REQUIRED'; end if;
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

-- 10) Password changes log every device out. The API Worker holds the service key and calls this after
--     changing a password; nobody else may run it.
create or replace function public.revoke_user_sessions(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  delete from auth.refresh_tokens where user_id = p_user::text;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.revoke_user_sessions(uuid) from public;
revoke all on function public.revoke_user_sessions(uuid) from anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;
