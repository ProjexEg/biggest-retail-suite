-- 0136: the till reports what it actually holds, so a silent device is visible instead of assumed fine.
--
-- 0135 and the bootstrap fix carry settings to the till. Carrying them is not the same as the till having them: a device
-- can be bootstrapped before a value was set, can miss a change while it is off, or can hold a default because nobody
-- ever set the key. None of that was visible anywhere, and a till that runs on a default discount cap looks exactly
-- like a till that runs on the office's value.
--
-- This is the storage for the report the till sends with its heartbeat: per key the effective value, where it came from
-- (the office's value, the office's default, or never received), the version and when it arrived, plus the device's own
-- lastSyncAt and lastBootstrapAt and the keys it knows nothing about. The console reads it; nothing here decides
-- anything, it only records what the device said.

create table if not exists public.device_settings_reports (
  device_id text primary key references public.sync_devices(id) on delete cascade,
  company_id uuid not null,
  branch_id uuid not null,
  reported_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_bootstrap_at timestamptz,
  silent_keys text[] not null default '{}'::text[],
  settings jsonb not null default '{}'::jsonb
);

create index if not exists device_settings_reports_company_idx on public.device_settings_reports (company_id, branch_id);

alter table public.device_settings_reports enable row level security;

drop policy if exists device_settings_reports_read on public.device_settings_reports;
create policy device_settings_reports_read on public.device_settings_reports
  for select to authenticated using (company_id = public.current_company_id());

grant select on public.device_settings_reports to authenticated;
