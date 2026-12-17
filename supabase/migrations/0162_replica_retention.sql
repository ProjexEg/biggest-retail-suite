-- 0162: the replica change log is pruned only below what every live branch has acknowledged.
--
-- This file is the state applied to the live database, including three things the first draft did not carry:
-- a consumer's branch is validated and resolved from the device registry (replica_consumer_branch), the two new
-- tables and the four functions are closed to anon and authenticated rather than left on Supabase's default
-- grants, and pg_cron is enabled so the schedule below actually exists.
--
-- 0159 started capturing every write to every mirrored table and nothing removes it. A plain age window would
-- delete changes a branch has not read, and the branch would then apply an empty window and call itself caught
-- up: silent data loss, worse than a large table. So the cloud keeps one row per consumer (the branch server),
-- the branch acknowledges after it has applied a window, and the prune never removes a row at or above the
-- oldest live acknowledgement. What it does remove is recorded in replica_retention.pruned_below_txid, and every
-- catch-up reads that first: a branch whose own position is below it stops and takes a fresh full copy instead
-- of applying a window it cannot complete.

create table if not exists public.replica_consumers(
  device_id text primary key,
  branch_id uuid,
  watermark_txid bigint not null default 0,
  last_seen_id bigint not null default 0,
  acked_at timestamptz not null default now(),
  requires_resnapshot boolean not null default false,
  note text
);

create table if not exists public.replica_retention(
  id integer primary key default 1,
  pruned_below_txid bigint not null default 0,
  pruned_rows bigint not null default 0,
  pruned_at timestamptz,
  constraint replica_retention_single check (id = 1)
);
insert into public.replica_retention(id) values (1) on conflict (id) do nothing;

-- Wired by the database owner: a consumer that knows its branch sends it and it is validated; a consumer that
-- does not (the local server is company-wide by design) is resolved from the device registry when its id is a
-- registered till, and recorded without a branch otherwise.
create or replace function public.replica_consumer_branch(p_device text, p_branch uuid)
returns uuid language plpgsql stable security definer set search_path=public as $$
declare v_branch uuid;
begin
  if p_branch is not null then
    if not exists (select 1 from public.branches where id = p_branch) then raise exception 'BRANCH_NOT_FOUND'; end if;
    return p_branch;
  end if;
  select branch_id into v_branch from public.sync_devices where id = p_device;
  return v_branch;
end $$;

-- A branch calls this after it has applied a window, never before: the acknowledgement is the only thing that
-- says a change has been consumed, so it has to follow the local commit. It answers with the pruned floor and
-- whether this branch is now below it, so the caller can tell the operator to take a fresh copy.
create or replace function public.replica_ack(p_device text, p_branch uuid, p_watermark bigint, p_last_seen_id bigint)
returns table(pruned_below bigint, must_resnapshot boolean)
language plpgsql security definer set search_path=public as $$
declare v_floor bigint; v_branch uuid;
begin
  select coalesce(pruned_below_txid,0) into v_floor from public.replica_retention where id=1;
  v_floor := coalesce(v_floor,0);
  v_branch := public.replica_consumer_branch(p_device, p_branch);
  insert into public.replica_consumers(device_id,branch_id,watermark_txid,last_seen_id,acked_at,requires_resnapshot)
  values (p_device,v_branch,coalesce(p_watermark,0),coalesce(p_last_seen_id,0),now(),coalesce(p_watermark,0) < v_floor)
  on conflict (device_id) do update set
    branch_id = coalesce(excluded.branch_id, public.replica_consumers.branch_id),
    -- a stale acknowledgement must never pull the floor down behind a branch that has moved on
    watermark_txid = greatest(public.replica_consumers.watermark_txid, excluded.watermark_txid),
    -- a window with no rows must not zero a position this machine already reached
    last_seen_id = greatest(public.replica_consumers.last_seen_id, excluded.last_seen_id),
    acked_at = now(),
    requires_resnapshot = excluded.requires_resnapshot;
  return query select v_floor, coalesce(p_watermark,0) < v_floor;
end $$;

-- A branch announces itself the moment it starts a full copy, with the mark that copy is taken at. Without this
-- the copy is invisible to the prune: a shop that takes an hour to copy would find the window it means to catch up
-- from already deleted, and would re-copy for ever. The floor then cannot rise above a copy in progress.
create or replace function public.replica_copy_started(p_device text, p_branch uuid, p_mark bigint)
returns void language plpgsql security definer set search_path=public as $$
declare v_branch uuid;
begin
  v_branch := public.replica_consumer_branch(p_device, p_branch);
  insert into public.replica_consumers(device_id,branch_id,watermark_txid,last_seen_id,acked_at,requires_resnapshot,note)
  values (p_device,v_branch,coalesce(p_mark,0),0,now(),false,'copying')
  on conflict (device_id) do update set
    branch_id = coalesce(excluded.branch_id, public.replica_consumers.branch_id),
    watermark_txid = excluded.watermark_txid,
    acked_at = now(),
    requires_resnapshot = false,
    note = 'copying';
end $$;

-- The prune. floor = the lower of the oldest live acknowledgement and the start of the grace window, so recent
-- history survives even when everyone is caught up. A consumer silent for longer than the dead window stops
-- holding the table open and is marked for a fresh copy; a size backstop moves the floor up to the next live
-- consumer and marks everyone below it. Batched, so it never holds a long lock on the table the tills write to.
create or replace function public.replica_prune(
  p_keep_days integer default 7,
  p_dead_days integer default 14,
  p_batch integer default 10000,
  p_max_rows bigint default 2000000
) returns table(deleted bigint, floor_txid bigint, marked_for_copy integer)
language plpgsql security definer set search_path=public as $$
declare
  v_grace bigint;
  v_live bigint;
  v_floor bigint;
  v_cut bigint;
  v_rows bigint;
  v_deleted bigint := 0;
  v_marked integer := 0;
  v_n integer;
begin
  -- the oldest row still inside the grace window: everything newer than it is kept whatever anyone has read
  select coalesce(min(txid), 9223372036854775807) into v_grace
    from public.replica_change_log where changed_at >= now() - make_interval(days => p_keep_days);
  -- the oldest position among consumers that are still alive
  select coalesce(min(watermark_txid), 9223372036854775807) into v_live
    from public.replica_consumers where acked_at >= now() - make_interval(days => p_dead_days);
  v_floor := least(v_grace, v_live);
  if v_floor = 9223372036854775807 then v_floor := 0; end if;

  -- a branch silent past the dead window does not hold the table open; it re-copies when it returns
  update public.replica_consumers
     set requires_resnapshot = true,
         note = trim(both ' ' from coalesce(note,'') || ' silent since ' || to_char(acked_at,'YYYY-MM-DD'))
   where acked_at < now() - make_interval(days => p_dead_days) and not requires_resnapshot;
  get diagnostics v_marked = row_count;

  -- size backstop: the table wins, and the branches below the new floor pay for a full copy
  select count(*) into v_rows from public.replica_change_log;
  if v_rows > p_max_rows then
    select min(watermark_txid) into v_cut
      from public.replica_consumers
     where acked_at >= now() - make_interval(days => p_dead_days) and watermark_txid > v_floor;
    if v_cut is not null and v_cut > v_floor then
      update public.replica_consumers set requires_resnapshot = true
       where watermark_txid < v_cut and not requires_resnapshot;
      get diagnostics v_n = row_count;
      v_marked := v_marked + v_n;
      v_floor := v_cut;
    end if;
  end if;

  loop
    delete from public.replica_change_log
     where id in (select id from public.replica_change_log where txid < v_floor limit p_batch);
    get diagnostics v_n = row_count;
    exit when v_n = 0;
    v_deleted := v_deleted + v_n;
  end loop;

  update public.replica_retention
     set pruned_below_txid = greatest(pruned_below_txid, v_floor),
         pruned_rows = pruned_rows + v_deleted,
         pruned_at = now()
   where id = 1;

  return query select v_deleted, v_floor, v_marked;
end $$;


-- Added by the database owner: the two new tables and three functions default to anon/authenticated privileges in
-- Supabase and would be reachable through PostgREST, so the prune could be called by any signed-in user and the
-- consumer table read or written by anyone holding the anon key. The server reaches these over its direct
-- PostgreSQL connection, so nothing here needs an API grant.
alter table public.replica_consumers enable row level security;
alter table public.replica_retention enable row level security;
revoke all on public.replica_consumers from public, anon, authenticated, service_role;
revoke all on public.replica_retention from public, anon, authenticated, service_role;
revoke all on function public.replica_consumer_branch(text,uuid) from public, anon, authenticated, service_role;
revoke all on function public.replica_ack(text,uuid,bigint,bigint) from public, anon, authenticated, service_role;
revoke all on function public.replica_copy_started(text,uuid,bigint) from public, anon, authenticated, service_role;
revoke all on function public.replica_prune(integer,integer,integer,bigint) from public, anon, authenticated, service_role;

-- pg_cron is what runs the prune. Supabase ships it but does not enable it per project, so the extension is
-- created here when the platform offers it; on a Postgres without it the block below simply does not schedule.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
  end if;
exception when others then
  raise notice 'pg_cron not enabled: %', sqlerrm;
end $$;

-- Nothing prunes itself: this is the call. Supabase ships pg_cron, so the prune is scheduled here and runs every
-- half hour; where the extension is absent the block does nothing and a scheduler has to call
-- public.replica_prune() instead (the defaults are the design: 7-day grace, 14-day dead window, 2M rows).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'replica-prune';
    perform cron.schedule('replica-prune', '*/30 * * * *', 'select public.replica_prune()');
  end if;
exception when others then
  raise notice 'replica-prune not scheduled: %', sqlerrm;
end $$;
