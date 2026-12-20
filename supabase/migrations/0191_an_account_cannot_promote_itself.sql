-- 0191: an account cannot hand itself, or anyone else, a bigger role.
--
-- profiles has carried one permissive policy since 0003 (profile_self_or_admin, FOR ALL, "your own row or any row in
-- your company"), and RLS was the only thing standing between a signed-in account and every column of every colleague's
-- profile: role, custom_role_id, active, branch. The permission screens are closed on paper - set_role_permission
-- requires roles.manage and refuses anyone who is not a manager, and the roles and role_permission_sets tables refuse
-- writes from anyone but a manager - but the profile row underneath them was writable by any member of the company, so
-- a store-level account (the online manager) could hand itself a manager's role, or attach a custom permission set to
-- itself or to somebody else, without touching a single permission screen.
--
-- The rule now lives where the column lives: changing who an account is, or what it may reach, takes a manager. Every
-- other column of a profile stays editable exactly as before, so a person can still keep their own record up to date.
-- A request with no signed-in user (the service role, a migration, the API worker creating an account) is left alone:
-- there is no account to hold to the rule, and that path is already gated by the key it uses.

create or replace function public.profiles_privileges_stay_with_managers()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role public.app_role := public.current_app_role();
begin
  if new.role is not distinct from old.role
     and new.custom_role_id is not distinct from old.custom_role_id
     and new.active is not distinct from old.active
     and new.branch_id is not distinct from old.branch_id
     and new.company_id is not distinct from old.company_id then
    return new;
  end if;
  -- No signed-in account: the service role, a migration or the API worker. Those are gated by their own key.
  if v_role is null then return new; end if;
  if v_role not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  return new;
end $$;
revoke all on function public.profiles_privileges_stay_with_managers() from public, anon, authenticated;

drop trigger if exists profiles_privileges_stay_with_managers on public.profiles;
create trigger profiles_privileges_stay_with_managers before update on public.profiles
for each row execute function public.profiles_privileges_stay_with_managers();
