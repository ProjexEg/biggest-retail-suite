-- 0267: two loose ends 0266 left.
--
-- 0266 wrote 0214's body of refuse_stock_transfer verbatim, and 0214 predates 0222: the body it carries reads the role
-- without the coalesce 0222 added everywhere. So the migration that fixed the draft rule took the deactivated-account
-- guard off that one function. This puts 0222's guard back, the same rewrite 0263 used.
--
-- replica_ack differs from the tree by one comment line only (0162's note about a stale acknowledgement). Nothing to
-- decide there, so the body goes back as the tree has it.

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

do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'refuse_stock_transfer';
  if position('coalesce(public.current_app_role()::text' in d) = 0 then
    d := replace(d, 'public.current_app_role() not in (', 'coalesce(public.current_app_role()::text,'''') not in (');
    execute d;
  end if;
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'refuse_stock_transfer';
  if position('coalesce(public.current_app_role()::text' in d) = 0 then
    raise exception 'ROLE_GUARD_MISSING: refuse_stock_transfer';
  end if;
end $$;
