-- 0219: the change log keeps fourteen days, and a device that has gone quiet stops pinning it.
--
-- 0204 pruned change_log only below the oldest cursor any registered device reports, and never by age, on the argument
-- that a till replays the feed when it comes back on the line. That rule has a hole in production: sync_devices still
-- carries a laptop last seen on 13 December with cursor 2611, which is the first row in the log. The floor therefore
-- never moves, nothing is ever deleted, and change_log grows without limit - 2,455 rows and 2.8 MB today, all of it
-- below a device that has not synced in five days.
--
-- This keeps 0204's floor for every device that is still being seen, and adds two bounds:
--   * a device not seen for p_device_grace_days (default 14) stops pinning the floor. When it comes back, sync/pull
--     answers INVALID_CURSOR and the till takes a full resync - the path it already has for a lost cursor.
--   * no row older than p_keep_days (default 14) is kept, whatever the floor says.
-- Both are parameters, so a caller can be stricter or looser without a new migration.
--
-- Nothing here runs on its own: the daily pg_cron job keeps calling prune_change_log() with the defaults.

drop function if exists public.prune_change_log(integer);

create or replace function public.prune_change_log(
  p_batch integer default 10000,
  p_keep_days integer default 14,
  p_device_grace_days integer default 14
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_floor bigint;
  v_cutoff timestamptz;
  v_deleted bigint := 0;
  v_n integer;
  v_round integer := 0;
begin
  if p_batch is null or p_batch < 1 then raise exception 'BATCH_TOO_SMALL'; end if;
  if p_keep_days is null or p_keep_days < 1 then raise exception 'KEEP_DAYS_TOO_SMALL'; end if;
  if p_device_grace_days is null or p_device_grace_days < 1 then raise exception 'GRACE_DAYS_TOO_SMALL'; end if;

  v_cutoff := now() - make_interval(days => p_keep_days);

  -- The oldest position a device that is still being seen has to read. A device that has gone quiet for longer than the
  -- grace window stops pinning the log: it takes a full resync when it returns, which is what it already does when its
  -- cursor is unknown.
  select min(last_cursor) into v_floor
    from public.sync_devices
   where coalesce(active, true)
     and last_seen_at > now() - make_interval(days => p_device_grace_days);

  -- Nothing to delete when there is a live floor and the log does not reach it, and nothing older than the cutoff.
  loop
    v_round := v_round + 1;
    with doomed as (
      select seq from public.change_log
       where created_at < v_cutoff
         and (v_floor is null or seq < v_floor)
       order by seq
       limit p_batch
    )
    delete from public.change_log c using doomed d where c.seq = d.seq;
    get diagnostics v_n = row_count;
    v_deleted := v_deleted + v_n;
    exit when v_n < p_batch or v_round >= 10;
  end loop;

  return v_deleted;
end $$;

-- The server reaches this over its direct PostgreSQL connection, so nothing here needs an API grant.
revoke all on function public.prune_change_log(integer, integer, integer) from public, anon, authenticated, service_role;

-- The job itself is unchanged; it now calls the new signature with the defaults.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'change-log-prune';
    perform cron.schedule('change-log-prune', '15 3 * * *', 'select public.prune_change_log()');
  end if;
exception when others then
  raise notice 'change-log-prune not scheduled: %', sqlerrm;
end $$;
