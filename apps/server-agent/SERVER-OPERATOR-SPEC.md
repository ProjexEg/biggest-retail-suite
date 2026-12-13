# Local-server account (server_operator) — migration spec

Written by the branch-agent task agent for the database/API owner to apply. Nothing here is applied yet.
The branch program does not depend on it; the local-server program signs in against this contract once it exists.

## What the account is

A company-wide user (no branch) whose job is the local server: backups, restores, server settings, reading
backup reports. It must see **no** sales, stock, customers, purchases, branches or staff data.

Only `super_admin` and `admin` can create it, rename it, change its role, reset its password, disable it,
or issue a sign-in for it. Everyone else cannot see or touch it.

## 1. Role value

```sql
alter type public.app_role add value if not exists 'server_operator';
```

No existing policy names this role, so it starts with no access beyond company-wide reads — which is why
step 3 must add a restrictive policy: the read policies in `0001_core.sql` are `company_isolation_*`
(`company_id = current_company_id()`), not role allowlists, so a new role would otherwise read everything.

## 2. Permission keys

Add to the permission matrix (`role_permissions` / `role_permission_sets`), default denied for every role
except `server_operator`:

| key | means |
|---|---|
| `server.backup_run` | run a backup now, see backup results |
| `server.backup_restore` | run a restore (always audited, always needs a typed confirmation) |
| `server.settings` | change server settings (data dir, backup dir, schedule, pg_dump path, offsite) |
| `server.report_read` | read `backup_runs` and the failure alerts |
| `server.account_issue` | issue a sign-in for a `server_operator` account (admin/super_admin only) |

`super_admin`/`admin` get all five implicitly through their existing "everything" behaviour; do not grant
them to `branch_manager`, `stock_keeper`, `accountant` or `cashier`.

## 3. Data access (restrictive policies)

Server operator keeps access to exactly two tables (read-only) and its own profile row:

```sql
-- one restrictive policy per business table: nobody but a server operator is affected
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
    execute format('drop policy if exists server_operator_denied on public.%I', t);
    execute format($f$create policy server_operator_denied on public.%I as restrictive for all to authenticated
                      using (public.current_app_role() is distinct from 'server_operator')$f$, t);
  end loop;
end $$;

-- audit_logs: the operator writes its own rows (below) and may read them; it must not read other people's rows
drop policy if exists server_operator_denied on public.audit_logs;
create policy server_operator_denied on public.audit_logs as restrictive for select to authenticated
  using (public.current_app_role() is distinct from 'server_operator' or actor_id = auth.uid());

-- profiles: the operator sees only itself
drop policy if exists server_operator_denied on public.profiles;
create policy server_operator_denied on public.profiles as restrictive for select to authenticated
  using (public.current_app_role() is distinct from 'server_operator' or id = auth.uid());
```

`backup_runs` is not in the list: it stays readable to the operator (company_isolation already applies).

## 4. Who may manage the account

```sql
-- a server_operator row is company-wide and only admin/super_admin may write it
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
```

## 5. Audited issue-sign-in and password reset

```sql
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
create policy server_tickets_admin_only on public.server_signin_tickets for all to authenticated
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'))
  with check (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'));

/** Admin/super_admin issues a one-time sign-in for a server operator. Returns the raw token once. */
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

/** The server program redeems a ticket for a session; the ticket is single-use. */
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

/** Every server action, written by the program itself. */
create or replace function public.log_server_action(p_action text, p_entity text, p_entity_id text, p_after jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() not in ('server_operator','super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, after_data)
  values (public.current_company_id(), auth.uid(), p_action, p_entity, p_entity_id, p_after);
end $$;
```

Password reset is an **API** action, not SQL (it needs the service-role key against `auth.users`):
`POST /v1/server-operator/reset-password { userId, newPassword }`, allowed only to `super_admin`/`admin`,
which calls `auth.admin.updateUserById` and writes `server.password_reset` to `audit_logs`.

## 6. What the local server program does with it

1. Sign-in: email + password via `POST /auth/v1/token?grant_type=password`; store the refresh token in
   `server-config.json` next to the existing secrets (that file already lives outside the program folder).
2. Permissions snapshot: after sign-in, read the account's permission set and cache it in
   `server-config.json` (`lastPermissions`, `lastPermissionSync`). Offline, the local admin password still
   opens the UI, but only the actions in that cached set are offered — nothing widens offline.
3. Every action (backup run, restore, settings change, sign-in, password change) calls
   `log_server_action` when online, and appends to a local log file when offline, flushed on reconnect.
4. A redeemed ticket (`redeem_server_signin`) counts as a sign-in for audit purposes and is shown in the
   server UI as "تم الدخول بتصريح من المسؤول".

## 7. Acceptance checks for the database owner

- A `server_operator` login can read `backup_runs` and its own profile, and gets zero rows from `sales`,
  `stock_movements`, `customers`, `branches` and `profiles` (other rows).
- `branch_manager`, `stock_keeper`, `accountant`, `cashier` cannot create, update or list a
  `server_operator` profile, and cannot call `issue_server_signin`.
- `issue_server_signin` on a non-operator user raises `NOT_A_SERVER_OPERATOR`; the token works once, expires,
  and each issue/redeem writes an audit row naming both people.
