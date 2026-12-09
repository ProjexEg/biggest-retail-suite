-- First-owner bootstrap for BIGGEST.
-- No service-role key is exposed to the browser. The caller must be an authenticated
-- Supabase Auth user. Only the first invocation can create the initial super_admin.

create or replace function public.can_bootstrap_first_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.profiles
    where role = 'super_admin'
  );
$$;

revoke all on function public.can_bootstrap_first_admin() from public;
grant execute on function public.can_bootstrap_first_admin() to anon, authenticated;

create or replace function public.bootstrap_first_admin(p_full_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user uuid := auth.uid();
  v_name text := trim(coalesce(p_full_name, ''));
  v_company constant uuid := '10000000-0000-4000-8000-000000000001';
  v_branch constant uuid := '20000000-0000-4000-8000-000000000001';
  v_profile public.profiles%rowtype;
begin
  if v_user is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'INVALID_FULL_NAME' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users where id = v_user and email_confirmed_at is not null) then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;

  -- Serialize competing first-admin claims.
  perform pg_advisory_xact_lock(hashtextextended('biggest-first-admin-bootstrap-v1', 0));

  select * into v_profile from public.profiles where id = v_user;
  if found then
    if v_profile.role = 'super_admin' and v_profile.active then
      return jsonb_build_object('ok', true, 'already_configured', true, 'company_id', v_profile.company_id);
    end if;
    raise exception 'PROFILE_ALREADY_EXISTS' using errcode = '42501';
  end if;

  if exists (select 1 from public.profiles where role = 'super_admin') then
    raise exception 'FIRST_ADMIN_ALREADY_EXISTS' using errcode = '42501';
  end if;

  if not exists (select 1 from public.companies where id = v_company)
     or not exists (select 1 from public.branches where id = v_branch and company_id = v_company and active = true) then
    raise exception 'RUN_DATABASE_MIGRATIONS_FIRST' using errcode = 'P0002';
  end if;

  insert into public.profiles(id, company_id, branch_id, full_name, role, active)
  values (v_user, v_company, v_branch, v_name, 'super_admin', true);

  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (
    v_company,
    v_user,
    v_branch,
    'auth.first_super_admin_created',
    'profile',
    v_user::text,
    jsonb_build_object('fullName', v_name, 'role', 'super_admin')
  );

  return jsonb_build_object('ok', true, 'already_configured', false, 'company_id', v_company, 'role', 'super_admin');
end;
$$;

revoke all on function public.bootstrap_first_admin(text) from public, anon;
grant execute on function public.bootstrap_first_admin(text) to authenticated;
