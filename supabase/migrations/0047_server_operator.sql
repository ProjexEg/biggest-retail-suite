-- 0047_server_operator.sql
-- Seventh role for the local-server program: company-wide, audited, and blind to every business table.
-- Applied from apps/server-agent/SERVER-OPERATOR-SPEC.md (the enum value is added in its own step).

-- 1) permission keys, default denied for everyone except the operator itself
insert into public.role_permissions (company_id, role, permission, allowed)
select c.id, r.role::public.app_role, k.key, (r.role = 'server_operator')
  from public.companies c
  cross join (values ('server_operator'),('super_admin'),('admin'),('branch_manager'),('stock_keeper'),('accountant'),('cashier')) as r(role)
  cross join (values ('server.backup_run'),('server.backup_restore'),('server.settings'),('server.report_read'),('server.account_issue')) as k(key)
 where not exists (
   select 1 from public.role_permissions rp
    where rp.company_id = c.id and rp.role = r.role::public.app_role and rp.permission = k.key
 );

-- 2) the operator reads nothing from the business tables, keeps its own profile and backup_runs
do $$
declare t text;
begin
  foreach t in array array[
    'branches','locations','categories','models','model_images','variants','stock_movements','stock_intakes',
    'stock_intake_lines','transfers','transfer_lines','customers','sales','sale_lines','sale_payments','returns',
    'return_lines','cash_shifts','attendance_events','permission_grants','settings_versions','feature_flags',
    'online_orders','outbox','change_log','sync_devices','inventory_policy','quotas','expenses','cashbox_movements',
    'notifications','roles','role_permission_sets'
  ] loop
    if to_regclass(format('public.%I', t)) is null then continue; end if;
    execute format('drop policy if exists server_operator_denied on public.%I', t);
    execute format($f$create policy server_operator_denied on public.%I as restrictive for all to authenticated
                      using (public.current_app_role() is distinct from 'server_operator')$f$, t);
  end loop;
end $$;

drop policy if exists server_operator_denied on public.audit_logs;
create policy server_operator_denied on public.audit_logs as restrictive for select to authenticated
  using (public.current_app_role() is distinct from 'server_operator' or actor_id = auth.uid());

drop policy if exists server_operator_denied on public.profiles;
create policy server_operator_denied on public.profiles as restrictive for select to authenticated
  using (public.current_app_role() is distinct from 'server_operator' or id = auth.uid());

-- 3) only admin/super_admin may write an operator profile, and it is always company-wide
create or replace function public.guard_server_operator_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op in ('INSERT','UPDATE') and new.role = 'server_operator') then
    if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
    if new.branch_id is not null then raise exception 'SERVER_OPERATOR_IS_COMPANY_WIDE'; end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_server_operator on public.profiles;
create trigger guard_server_operator before insert or update on public.profiles
  for each row execute function public.guard_server_operator_profile();

-- 4) audited one-time sign-in
create table if not exists public.server_signin_tickets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  user_id uuid not null references public.profiles(id) on delete cascade,
  issued_by uuid not null references public.profiles(id),
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.server_signin_tickets enable row level security;
drop policy if exists server_tickets_admin_only on public.server_signin_tickets;
create policy server_tickets_admin_only on public.server_signin_tickets for all to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'))
  with check (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'));

create or replace function public.issue_server_signin(p_user uuid, p_minutes int default 30)
returns text language plpgsql security definer set search_path = public as $$
declare v_token text; v_company uuid;
begin
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select company_id into v_company from public.profiles where id = p_user and role = 'server_operator' and active;
  if v_company is null or v_company <> public.current_company_id() then raise exception 'NOT_A_SERVER_OPERATOR'; end if;
  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.server_signin_tickets(company_id, user_id, issued_by, token_hash, expires_at)
  values (v_company, p_user, auth.uid(), encode(digest(v_token,'sha256'),'hex'), now() + make_interval(mins => greatest(5, least(p_minutes, 240))));
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, after_data)
  values (v_company, auth.uid(), 'server.signin_issued', 'profile', p_user::text, jsonb_build_object('minutes', p_minutes));
  return v_token;
end $$;

create or replace function public.redeem_server_signin(p_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  select user_id into v_user from public.server_signin_tickets
   where token_hash = encode(digest(p_token,'sha256'),'hex') and used_at is null and expires_at > now()
   for update;
  if v_user is null then raise exception 'TICKET_INVALID'; end if;
  update public.server_signin_tickets set used_at = now() where token_hash = encode(digest(p_token,'sha256'),'hex');
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id)
  select company_id, v_user, 'server.signin_redeemed', 'profile', v_user::text from public.profiles where id = v_user;
  return v_user;
end $$;

create or replace function public.log_server_action(p_action text, p_entity text, p_entity_id text, p_after jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('server_operator','super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, after_data)
  values (public.current_company_id(), auth.uid(), p_action, p_entity, p_entity_id, p_after);
end $$;

revoke all on function public.issue_server_signin(uuid,int) from public, anon;
revoke all on function public.redeem_server_signin(text) from public, anon;
revoke all on function public.log_server_action(text,text,text,jsonb) from public, anon;
grant execute on function public.issue_server_signin(uuid,int) to authenticated;
grant execute on function public.redeem_server_signin(text) to authenticated;
grant execute on function public.log_server_action(text,text,text,jsonb) to authenticated;
