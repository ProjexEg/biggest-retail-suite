-- Rollback for 0274: the admin guard fires on a role change only, as 0050 wrote it.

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
