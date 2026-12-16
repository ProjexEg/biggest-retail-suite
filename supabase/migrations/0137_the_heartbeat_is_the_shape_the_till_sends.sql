-- 0137: the heartbeat table takes the body the till actually sends.
--
-- 0136 guessed the shape before the till's own payload existed. The till sends `POST /v1/device/heartbeat` with the
-- device token in a header and this body: deviceId, branchId, sentAt, appVersion, and settings carrying lastSyncAt,
-- lastBootstrapAt, fromBootstrap, silentKeys and a `keys` array where every key the till reads appears with its own
-- source (office_value, office_default or never_received), its effective value as a string, its version and when it
-- arrived. A list built only from what arrived cannot tell "the office never set this" from "this till never heard it",
-- which is the whole point of the screen, so the array is what is stored.
--
-- The 0136 table is empty and was created minutes ago, so it is replaced rather than migrated: no data to preserve.

drop table if exists public.device_settings_reports;

create table public.device_heartbeats (
  device_id text primary key references public.sync_devices(id) on delete cascade,
  company_id uuid not null,
  branch_id uuid,
  sent_at timestamptz,
  received_at timestamptz not null default now(),
  app_version text,
  last_sync_at timestamptz,
  last_bootstrap_at timestamptz,
  from_bootstrap boolean not null default false,
  silent_keys text[] not null default '{}'::text[],
  keys jsonb not null default '[]'::jsonb
);

create index if not exists device_heartbeats_company_idx on public.device_heartbeats (company_id, branch_id);

alter table public.device_heartbeats enable row level security;

drop policy if exists device_heartbeats_read on public.device_heartbeats;
create policy device_heartbeats_read on public.device_heartbeats
  for select to authenticated using (company_id = public.current_company_id());

grant select on public.device_heartbeats to authenticated;
