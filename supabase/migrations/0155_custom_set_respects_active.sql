-- 0155: a deactivated account is not judged by its custom set either.
--
-- 0154 reads the custom set without looking at profiles.active, while the role path (through current_app_role())
-- only answers for an active account. That asymmetry means a deactivated account that still carries a custom set
-- keeps passing has_permission() checks. The custom path now requires active = true as well, so both paths agree:
-- a deactivated account passes no permission check at all.
--
-- No live account has a custom set, so nothing changes for the seven active accounts or the fourteen deactivated
-- ones until someone is given a set.

create or replace function public.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.custom_role_id is not null)
      then coalesce((
        select bool_or(s.allowed) from public.role_permission_sets s
        join public.profiles p on p.custom_role_id = s.role_id
        where p.id = auth.uid() and p.active and s.permission = p_permission
      ), false)
    else coalesce((
      select bool_or(allowed) from public.role_permissions
      where company_id = public.current_company_id()
        and role = public.current_app_role()
        and permission = p_permission
    ), false)
  end;
$function$;
