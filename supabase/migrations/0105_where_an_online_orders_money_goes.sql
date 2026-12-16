-- 0105 — where an online order's money goes, once the shop has chosen a destination.
--
-- Proved before this: no path writes online revenue into a cashbox at all. This adds the destination as a setting rather
-- than a code change: a row in online_payment_settings names the cashbox and whether the recording is on. With no row, or
-- with enabled = false, nothing is written and the order is only marked paid, exactly as today.
create table if not exists public.online_payment_settings(
  company_id uuid primary key references public.companies(id),
  cashbox_id uuid references public.cashboxes(id),
  enabled boolean not null default false,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.record_online_payment_movement(p_order uuid, p_kind text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare o public.online_orders%rowtype; cfg public.online_payment_settings%rowtype;
begin
  if p_kind not in ('income','refund') then raise exception 'INVALID_ONLINE_PAYMENT_KIND'; end if;
  select * into o from public.online_orders where id = p_order;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  select * into cfg from public.online_payment_settings where company_id = o.company_id;
  -- No destination chosen yet: record nothing rather than invent a cashbox.
  if not found or not cfg.enabled or cfg.cashbox_id is null then return; end if;
  -- One movement per order per kind, so a repeated payment update cannot double the money.
  if exists(select 1 from public.cashbox_movements where reference_type = 'online_order' and reference_id = p_order and kind = p_kind) then return; end if;
  insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason)
  values(cfg.cashbox_id, p_kind, o.total_minor, 'online_order', p_order, auth.uid(),
    case p_kind when 'income' then 'تحصيل طلب أونلاين ' else 'استرداد طلب أونلاين ' end || coalesce(o.order_no, ''));
end $$;

revoke all on function public.record_online_payment_movement(uuid,text) from public, anon;
grant execute on function public.record_online_payment_movement(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION public.set_order_payment_status(p_order uuid, p_status text, p_method text DEFAULT NULL::text, p_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.online_orders%rowtype; ok boolean;
begin
  if public.current_app_role() is null or not public.has_permission('orders.verify_payment') then raise exception 'FORBIDDEN'; end if;
  if p_status not in ('unpaid','awaiting_verification','paid','failed','refunded') then raise exception 'INVALID_PAYMENT_STATUS'; end if;
  select * into o from public.online_orders where id = p_order and company_id = public.current_company_id() for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  ok := (o.payment_status = 'unpaid' and p_status in ('awaiting_verification','paid','failed'))
     or (o.payment_status = 'awaiting_verification' and p_status in ('paid','failed','unpaid'))
     or (o.payment_status = 'failed' and p_status in ('unpaid','awaiting_verification'))
     or (o.payment_status = 'paid' and p_status = 'refunded');
  if not ok then raise exception 'INVALID_PAYMENT_TRANSITION'; end if;
  if o.status = 'cancelled' and p_status in ('paid','awaiting_verification') then raise exception 'ORDER_CANCELLED'; end if;
  p_reference := nullif(trim(coalesce(p_reference, '')), ''); p_note := nullif(trim(coalesce(p_note, '')), '');
  if p_status in ('paid','refunded') and coalesce(length(coalesce(p_reference, p_note)), 0) < 3 then raise exception 'PAYMENT_EVIDENCE_REQUIRED'; end if;
  perform set_config('app.payment_rpc', '1', true);
  update public.online_orders set payment_status = p_status,
         payment_method = coalesce(nullif(trim(p_method), ''), payment_method),
         payment_reference = coalesce(p_reference, p_note, payment_reference),
         payment_verified_by = case when p_status = 'paid' then auth.uid() else payment_verified_by end,
         payment_verified_at = case when p_status = 'paid' then now() else payment_verified_at end
   where id = p_order;
  perform set_config('app.payment_rpc', '0', true);
  -- The money. A payment that becomes real is recorded against the cashbox the shop chose, when it has chosen one;
  -- until then this does nothing and the order is only marked paid. A refund writes the mirror movement.
  if p_status = 'paid' and o.payment_status in ('unpaid', 'awaiting_verification') then
    perform public.record_online_payment_movement(p_order, 'income');
  elsif p_status = 'refunded' then
    perform public.record_online_payment_movement(p_order, 'refund');
  end if;
  perform public.write_audit('online_order.payment_changed', 'online_order', p_order::text,
    jsonb_build_object('payment_status', o.payment_status),
    jsonb_build_object('payment_status', p_status, 'method', p_method, 'reference', p_reference, 'note', p_note));
end $function$
