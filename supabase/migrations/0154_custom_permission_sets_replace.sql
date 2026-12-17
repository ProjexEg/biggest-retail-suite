-- 0154: an account with a custom permission set is judged by that set alone.
--
-- Today has_permission() ORs two sources: the account's role in the company matrix (role_permissions), and any
-- custom set attached to the account (role_permission_sets through profiles.custom_role_id). An OR can only add
-- permissions: unticking a box on a per-account screen would change nothing while the screen claimed otherwise.
--
-- After this migration:
--   * an account with profiles.custom_role_id set is judged only by its custom set - a key absent from the set, or
--     present with allowed = false, is denied, even when the account's role holds it in the matrix;
--   * an account without a custom set is judged exactly as it is today - no row changes, no behaviour change.
-- The seven live accounts have no custom_role_id, so nothing about them changes when this runs.
--
-- Scope and limits, stated plainly:
--   * This governs permission-key checks (has_permission, and every function that calls it).
--   * It does NOT govern row-level access. The RLS policies on sales, returns, stock and the rest compare
--     current_app_role() to role names, not permission keys. An account whose custom set removes sales.return would
--     still read its own branch's rows; it simply could not post a return. Narrowing what rows a custom set can see
--     is a separate migration and a separate decision.
--   * Roles remain the source of the baseline; a custom set is an exception attached to one person.

create or replace function public.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when exists (select 1 from public.profiles p where p.id = auth.uid() and p.custom_role_id is not null)
      then coalesce((
        select bool_or(s.allowed) from public.role_permission_sets s
        join public.profiles p on p.custom_role_id = s.role_id
        where p.id = auth.uid() and s.permission = p_permission
      ), false)
    else coalesce((
      select bool_or(allowed) from public.role_permissions
      where company_id = public.current_company_id()
        and role = public.current_app_role()
        and permission = p_permission
    ), false)
  end;
$function$;

-- Reading a person's effective permissions, for the screen that shows them.
create or replace function public.effective_permissions(p_profile uuid)
returns table(permission text, allowed boolean, source text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select s.permission, s.allowed, 'custom'::text
  from public.role_permission_sets s
  join public.profiles p on p.custom_role_id = s.role_id
  where p.id = p_profile
  union all
  select rp.permission, rp.allowed, 'role'::text
  from public.role_permissions rp
  join public.profiles p on p.id = p_profile and p.custom_role_id is null
  where rp.company_id = public.current_company_id() and rp.role = p.role;
$function$;

grant execute on function public.effective_permissions(uuid) to authenticated;
