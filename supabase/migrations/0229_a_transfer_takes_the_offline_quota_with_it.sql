-- 0229_a_transfer_takes_the_offline_quota_with_it.sql
-- The offline quota is the branch's promise of what it may sell with no internet. When the office dispatches stock out
-- of a branch, that promise has to shrink with the shelf: the unit is on a van, not on the counter, and a till that
-- still holds the old quota will happily sell it - the customer leaves with a shirt the branch no longer has.
--
-- The reduction is by the dispatched quantity and never below what the branch has already consumed, so a till that sold
-- the unit offline before the transfer went out keeps an honest zero rather than a negative allocation. The till sees
-- the smaller quota on its next pull; a sale that was already rung up before that pull is not lost, and 0228 flags it.
create or replace function public.dispatch_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path=public as $$
declare
  t public.transfers%rowtype;
  ln record;
  available bigint;
  reserved bigint;
  from_branch uuid;
begin
  select * into t from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found or public.current_app_role() not in ('super_admin','admin','stock_keeper','branch') then raise exception 'FORBIDDEN'; end if;
  if not public.on_my_stock_side(t.from_location) then raise exception 'FORBIDDEN_NOT_SENDER'; end if;
  if t.status not in ('approved','preparing') then raise exception 'TRANSFER_MUST_BE_APPROVED_FIRST'; end if;

  select branch_id into from_branch from public.locations where id = t.from_location and kind = 'branch';

  for ln in select variant_id,quantity_sent from public.transfer_lines where transfer_id = p_transfer loop
    perform pg_advisory_xact_lock(hashtextextended(t.from_location::text || ln.variant_id::text, 29));
    select coalesce(sum(quantity_delta),0) into available
      from public.stock_movements where company_id = t.company_id and location_id = t.from_location and variant_id = ln.variant_id;
    select coalesce(sum(quantity),0) into reserved
      from public.stock_reservations where location_id = t.from_location and variant_id = ln.variant_id
        and status = 'active' and expires_at > now();
    if available - reserved < ln.quantity_sent then raise exception 'INSUFFICIENT_STOCK'; end if;
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
    values(t.company_id,t.from_location,ln.variant_id,'transfer_out',-ln.quantity_sent,'transfer',p_transfer,'إرسال تحويل');
    -- What left the shelf leaves the offline promise too, never below what the branch already sold offline.
    if from_branch is not null then
      update public.branch_offline_quotas
         set allocated = greatest(consumed, allocated - ln.quantity_sent), version = version + 1
       where branch_id = from_branch and variant_id = ln.variant_id;
    end if;
  end loop;

  update public.transfers set status = 'in_transit' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.dispatched','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),jsonb_build_object('status','in_transit'));
end $$;
