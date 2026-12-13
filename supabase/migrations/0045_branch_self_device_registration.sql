-- 0045_branch_self_device_registration.sql
-- A branch PC must be able to provision itself on first sign-in so the till can work offline.
-- Until now only register_sync_device existed, which needs an admin, devices.manage and a
-- sensitive-action grant, so a fresh branch install could not register at all.
alter table public.sync_devices add column if not exists first_seen_at timestamptz;
alter table public.sync_devices add column if not exists device_name text;

create or replace function public.register_own_device(p_device_id text, p_token_hash text, p_device_name text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.current_company_id();
  my_branch uuid;
  existing public.sync_devices%rowtype;
begin
  if c is null or not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
  if p_device_id !~ '^[A-Za-z0-9._-]{4,60}$' then raise exception 'INVALID_DEVICE_ID'; end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_TOKEN_HASH'; end if;
  select branch_id into my_branch from public.profiles where id = auth.uid() and active;
  if my_branch is null then raise exception 'NO_BRANCH'; end if;
  if not exists (select 1 from public.branches where id = my_branch and company_id = c and active) then raise exception 'INVALID_BRANCH'; end if;

  select * into existing from public.sync_devices where id = p_device_id;
  if found then
    if existing.company_id <> c then raise exception 'DEVICE_TAKEN'; end if;
    -- a PC belongs to one branch: a branch account may re-register its own, never take another branch's
    if existing.branch_id is distinct from my_branch then raise exception 'DEVICE_TAKEN'; end if;
    update public.sync_devices
       set token_hash = p_token_hash, active = true, last_seen_at = now(),
           device_name = coalesce(p_device_name, device_name)
     where id = p_device_id;
  else
    insert into public.sync_devices(id, company_id, branch_id, token_hash, active, last_seen_at, first_seen_at, device_name)
    values (p_device_id, c, my_branch, p_token_hash, true, now(), now(), p_device_name);
  end if;
  perform public.write_audit('device.self_registered', 'sync_device', p_device_id, null,
    jsonb_build_object('branch_id', my_branch, 'name', p_device_name), my_branch);
end $$;
revoke all on function public.register_own_device(text,text,text) from public, anon;
grant execute on function public.register_own_device(text,text,text) to authenticated;

create or replace function public.revoke_own_device(p_device_id text)
returns void language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.current_company_id();
  my_branch uuid;
begin
  if c is null or not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
  select branch_id into my_branch from public.profiles where id = auth.uid() and active;
  update public.sync_devices set active = false, last_seen_at = now()
   where id = p_device_id and company_id = c and branch_id = my_branch;
  if not found then raise exception 'DEVICE_NOT_FOUND'; end if;
  perform public.write_audit('device.self_revoked', 'sync_device', p_device_id, null, null, my_branch);
end $$;
revoke all on function public.revoke_own_device(text) from public, anon;
grant execute on function public.revoke_own_device(text) to authenticated;
