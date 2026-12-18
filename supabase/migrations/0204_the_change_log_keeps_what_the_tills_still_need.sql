-- 0204: the change log is pruned to what the tills still need, never to an age.
--
-- 0153 shipped prune_change_log(p_keep_days) with a 180-day cutoff, and nothing ever scheduled it. An age cutoff is the
-- wrong rule for this table: change_log is the feed a till replays when it comes back on the line, and a shop that stays
-- away longer than the window would silently skip its own unsynced work. The safe floor is the oldest cursor any
-- registered device still reports - everything below it has been read by every device, everything at or above it has
-- not. If no device is registered there is no floor, and nothing is deleted.

drop function if exists public.prune_change_log(integer);

create or replace function public.prune_change_log(p_batch integer default 10000)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_floor bigint;
  v_deleted bigint := 0;
  v_n integer;
  v_round integer := 0;
begin
  if p_batch is null or p_batch < 1 then raise exception 'BATCH_TOO_SMALL'; end if;

  -- the oldest position any registered device still has to read
  select min(last_cursor) into v_floor from public.sync_devices;

  -- No registered device, no floor: hold everything. A device releases its floor by being removed from
  -- sync_devices, which is a deliberate act - this function never decides that a device is gone.
  if v_floor is null then
    return 0;
  end if;

  -- Bounded per call so one run can never hold a lock over the whole log; the next run continues where this stopped.
  loop
    v_round := v_round + 1;
    with doomed as (
      select seq from public.change_log where seq < v_floor order by seq limit p_batch
    )
    delete from public.change_log c using doomed d where c.seq = d.seq;
    get diagnostics v_n = row_count;
    v_deleted := v_deleted + v_n;
    exit when v_n < p_batch or v_round >= 10;
  end loop;

  return v_deleted;
end $$;

-- The server reaches this over its direct PostgreSQL connection, so nothing here needs an API grant.
revoke all on function public.prune_change_log(integer) from public, anon, authenticated, service_role;

-- Daily, not hourly: the floor only moves when a device syncs, so running more often buys nothing. pg_cron is enabled on
-- this project (1.6.4); where it is absent the block does nothing and a scheduler has to call public.prune_change_log().
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'change-log-prune';
    perform cron.schedule('change-log-prune', '15 3 * * *', 'select public.prune_change_log()');
  end if;
exception when others then
  raise notice 'change-log-prune not scheduled: %', sqlerrm;
end $$;
