-- The super admin's own row was frozen: set_role_permission raised SUPER_ADMIN_IS_FIXED for any caller, so the
-- one account that is meant to hold every permission could not tick or untick a box on its own row. The role
-- check that grants a super admin its powers does not read this matrix (it matches on role), so editing the row
-- cannot lock the account out. Anyone who is not a super admin still cannot touch that row.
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
  if p_role = 'super_admin' and public.current_app_role() <> 'super_admin' then
    raise exception 'SUPER_ADMIN_IS_FIXED';
  end if;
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

  perform public.write_audit('role.permission_changed', 'role_permission', p_role::text || ':' || p_permission,
    jsonb_build_object('allowed', v_before), jsonb_build_object('allowed', p_allowed));
end $function$;
