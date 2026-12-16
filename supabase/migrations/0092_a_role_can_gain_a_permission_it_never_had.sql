-- 0092 — a role can be given a permission it never had a row for.
--
-- set_role_permission only updated an existing role_permissions row and raised UNKNOWN_PERMISSION otherwise. Six roles
-- carry a row for every permission, but server_operator carries only five, so 28 of the boxes in the permission matrix
-- could not be ticked at all: the admin read «UNKNOWN_PERMISSION» and nothing changed. The permission catalogue is the
-- set of permissions the company knows about (any role having a row), so a permission inside that catalogue is now
-- inserted for the role being granted; a name outside the catalogue is still refused.

create or replace function public.set_role_permission(p_role app_role, p_permission text, p_allowed boolean, p_grant uuid default null::uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_before boolean;
  v_known boolean;
begin
  perform public.require_sensitive('roles.manage', p_grant);
  if p_role = 'super_admin' then raise exception 'SUPER_ADMIN_IS_FIXED'; end if;
  if p_role = 'admin' and public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_allowed and public.current_app_role() <> 'super_admin' then
    perform public.assert_grantable(array[p_permission]);
  end if;

  -- The catalogue, not this role's rows, decides whether the name is real.
  select exists (
    select 1 from public.role_permissions
     where company_id = public.current_company_id() and permission = p_permission
  ) into v_known;
  if not v_known then raise exception 'UNKNOWN_PERMISSION'; end if;

  select allowed into v_before
    from public.role_permissions
   where company_id = public.current_company_id() and role = p_role and permission = p_permission;

  insert into public.role_permissions (company_id, role, permission, allowed, updated_by, updated_at)
  values (public.current_company_id(), p_role, p_permission, p_allowed, auth.uid(), now())
  on conflict (company_id, role, permission)
  do update set allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = now();

  -- v_before stays null when the role had no row: the audit says the box did not exist rather than that it was false.
  perform public.write_audit('role.permission_changed', 'role_permission', p_role::text || ':' || p_permission,
    jsonb_build_object('allowed', v_before), jsonb_build_object('allowed', p_allowed));
end $function$;

revoke all on function public.set_role_permission(app_role, text, boolean, uuid) from public, anon;
grant execute on function public.set_role_permission(app_role, text, boolean, uuid) to authenticated;
