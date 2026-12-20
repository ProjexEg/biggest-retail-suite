-- 0214: a draft belongs to the side writing it, so the receiving side cannot decline one yet.
--
-- 0213 let either side of a transfer end it while it was still a draft, approved or preparing. A draft is the sender's
-- own work: the branch it is aimed at has not been asked anything yet, and «رفض» there cancels a document the sender is
-- still writing. The console showed that button to the receiving branch, which is how it was noticed.
--
-- The receiving side now declines from the moment the transfer is approved (approved, preparing) - the point where the
-- sender has committed to it. The sending side keeps its own draft to withdraw. Company-wide accounts (super admin,
-- admin) are on both sides and keep both.

create or replace function public.refuse_stock_transfer(p_transfer uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare t public.transfers%rowtype;
begin
  select * into t from public.transfers where id = p_transfer and company_id = public.current_company_id() for update;
  if not found then raise exception 'TRANSFER_NOT_FOUND'; end if;
  if public.current_app_role() not in ('super_admin','admin','stock_keeper','branch','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if t.status not in ('draft','approved','preparing') then raise exception 'INVALID_TRANSFER_STATE'; end if;
  -- Nobody outside the transfer may cancel it: the branch asked may decline, the sender may withdraw.
  if not (public.on_my_stock_side(t.from_location) or public.on_my_stock_side(t.to_location)) then raise exception 'FORBIDDEN'; end if;
  if t.status = 'draft' and not public.on_my_stock_side(t.from_location) then raise exception 'ONLY_THE_SENDER_CAN_DECLINE_A_DRAFT'; end if;
  update public.transfers set status = 'cancelled' where id = p_transfer;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(t.company_id,auth.uid(),'transfer.refused','transfer',p_transfer::text,
    jsonb_build_object('status',t.status),jsonb_build_object('status','cancelled','reason',coalesce(p_reason,'')));
end $$;
