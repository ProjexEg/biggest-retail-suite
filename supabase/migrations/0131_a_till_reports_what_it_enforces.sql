-- 0131: a till reports what it enforces, so the office can see silence.
--
-- A till that never received a setting looks exactly like a till that received the right one: the sale goes
-- through and nothing is wrong on any screen. The device heartbeat carries the till's own account of its
-- settings, and this is where the shop keeps the last one it heard, per device.

create table if not exists public.device_heartbeats(
  device_id text primary key,
  branch_id uuid,
  company_id uuid,
  received_at timestamptz not null default now(),
  sent_at timestamptz,
  app_version text,
  settings jsonb not null default '{}'::jsonb,
  silent_keys text[] not null default '{}'::text[]
);

create index if not exists device_heartbeats_received on public.device_heartbeats(received_at desc);
