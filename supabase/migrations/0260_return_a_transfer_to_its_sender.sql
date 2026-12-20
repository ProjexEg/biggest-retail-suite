-- 0260: a shipment that never arrives comes back to the shelf it left.
--
-- Dispatch takes the quantity out of the sender's location (transfer_out). Receiving puts it into the receiver's.
-- Nothing in between could give it back: refuse_stock_transfer only accepts draft/approved/preparing, so a transfer
-- already in transit (lost, damaged, refused at the door, sent to the wrong branch) left the stock in limbo - out of
-- the sender's ledger and never into anyone else's. This is the missing step: the outstanding quantity (sent minus
-- already received) goes back to the sending location, the part that was received stays where it was received, and the
-- transfer is closed as cancelled with the reason recorded.
create or replace function public.return_stock_transfer(p_transfer uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.transfers%rowtype;
  ln record;
  outstanding int;
begin
  select * into t from public.transfers
    where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then
    raise exception 'FORBIDDEN';
  end if;
  if t.status not in ('in_transit','partially_received') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  -- Either side may call it off: the sender when the goods come back, the receiver when they never turned up.
  if not (public.on_my_stock_side(t.from_location) or public.on_my_stock_side(t.to_location)) then
    raise exception 'FORBIDDEN';
  end if;

  for ln in select variant_id, quantity_sent, quantity_received
              from public.transfer_lines where transfer_id = p_transfer loop
    outstanding := coalesce(ln.quantity_sent,0) - coalesce(ln.quantity_received,0);
    continue when outstanding <= 0;
    perform pg_advisory_xact_lock(hashtextextended(t.from_location::text || ln.variant_id::text, 29));
    insert into public.stock_movements(company_id,location_id,variant_id,kind,quantity_delta,reference_type,reference_id,reason)
    values (t.company_id, t.from_location, ln.variant_id, 'transfer_return', outstanding, 'transfer', p_transfer,
            coalesce(nullif(btrim(p_reason),''), 'إرجاع للمرسل'));
  end loop;

  update public.transfers set status = 'cancelled' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values (t.company_id, auth.uid(), 'transfer.returned_to_sender', 'transfer', p_transfer::text,
    jsonb_build_object('status', t.status), jsonb_build_object('status','cancelled','reason',coalesce(p_reason,'')));
end $$;
revoke all on function public.return_stock_transfer(uuid,text) from public, anon;
grant execute on function public.return_stock_transfer(uuid,text) to authenticated;

-- The console calls this by name; a new function is invisible to PostgREST until it reloads its schema, and the
-- caller gets a 404 on a function that exists (batch D hit exactly that).
notify pgrst, 'reload schema';
