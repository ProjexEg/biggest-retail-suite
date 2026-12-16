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
-- The branch side wrote their own version of this table as their 0131; it is folded in here rather than kept as a second
-- definition, because two migrations creating one table is how a chain ends up applying only whichever ran first.

drop table if exists public.device_settings_reports;

-- Two trees apply this chain. The cloud's migrations run here; the branch side's tree carries its own 0131, which
-- creates this same table with a narrower shape and sorts before 0137. So nothing here may assume the table is absent:
-- it is created only when missing, and every column is added only when missing. Where their 0131 already ran this is a
-- no-op that widens the table; where it did not, this is the full definition. Both end with the same columns, the same
-- types, the same defaults and the same indexes.
create table if not exists public.device_heartbeats (
  device_id text primary key,
  company_id uuid,
  branch_id uuid,
  sent_at timestamptz,
  received_at timestamptz not null default now(),
  app_version text,
  last_sync_at timestamptz,
  last_bootstrap_at timestamptz,
  from_bootstrap boolean not null default false,
  silent_keys text[] not null default '{}'::text[],
  keys jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb
);

alter table public.device_heartbeats add column if not exists company_id uuid;
alter table public.device_heartbeats add column if not exists branch_id uuid;
alter table public.device_heartbeats add column if not exists sent_at timestamptz;
alter table public.device_heartbeats add column if not exists received_at timestamptz not null default now();
alter table public.device_heartbeats add column if not exists app_version text;
alter table public.device_heartbeats add column if not exists last_sync_at timestamptz;
alter table public.device_heartbeats add column if not exists last_bootstrap_at timestamptz;
alter table public.device_heartbeats add column if not exists from_bootstrap boolean not null default false;
alter table public.device_heartbeats add column if not exists silent_keys text[] not null default '{}'::text[];
alter table public.device_heartbeats add column if not exists keys jsonb not null default '[]'::jsonb;
alter table public.device_heartbeats add column if not exists settings jsonb not null default '{}'::jsonb;

-- Where their 0131 created company_id nullable, fill it from the device record and then tighten it, so both paths end
-- with the same nullability. Skipped if a row cannot be resolved, because a NOT NULL that cannot be met is worse than a
-- column that stays loose.
update public.device_heartbeats h set company_id = d.company_id
  from public.sync_devices d where d.id = h.device_id and h.company_id is null;
do $$
begin
  if not exists (select 1 from public.device_heartbeats where company_id is null) then
    execute 'alter table public.device_heartbeats alter column company_id set not null';
  end if;
end $$;

create index if not exists device_heartbeats_company_idx on public.device_heartbeats (company_id, branch_id);
create index if not exists device_heartbeats_received on public.device_heartbeats (received_at desc);

alter table public.device_heartbeats enable row level security;

drop policy if exists device_heartbeats_read on public.device_heartbeats;
create policy device_heartbeats_read on public.device_heartbeats
  for select to authenticated using (company_id = public.current_company_id());

grant select on public.device_heartbeats to authenticated;
