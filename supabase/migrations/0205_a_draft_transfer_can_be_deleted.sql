-- 0205: a draft transfer can be deleted, so a wrong draft stops needing approve-then-reject.
--
-- Until now the only way to get rid of a transfer created by mistake was to approve it and then reject it, which
-- writes two movements and an audit trail for something that never happened. A draft has moved no stock at all -
-- dispatch_stock_transfer is what takes it out of the sender - so deleting one is safe by construction.
--
-- Anything past draft is refused here on purpose: once a transfer is approved or dispatched the stock history matters
-- and the answer is refuse_stock_transfer (a cancel), not a delete.

create or replace function public.delete_stock_transfer(p_transfer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  select * into t from public.transfers
   where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if t.status <> 'draft' then raise exception 'ONLY_DRAFTS_CAN_BE_DELETED'; end if;

  if public.current_app_role() not in ('super_admin','admin','stock_keeper') then
    if not public.is_branch_user() then raise exception 'FORBIDDEN'; end if;
    if not (public.owns_location(t.from_location) or public.owns_location(t.to_location)) then
      raise exception 'FORBIDDEN';
    end if;
  end if;

  delete from public.transfer_lines where transfer_id = p_transfer;
  delete from public.transfers where id = p_transfer;

  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id, auth.uid(), 'transfer.deleted_draft', 'transfer', p_transfer::text,
    jsonb_build_object('document_no',t.document_no,'status',t.status,'from_location',t.from_location,'to_location',t.to_location),
    jsonb_build_object('deleted',true));
end $$;

revoke execute on function public.delete_stock_transfer(uuid) from public, anon;
grant  execute on function public.delete_stock_transfer(uuid) to authenticated, service_role;
