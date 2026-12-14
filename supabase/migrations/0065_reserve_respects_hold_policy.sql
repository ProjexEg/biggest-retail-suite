-- 0065: a re-reserved hold follows the same policy as a new order.
--
-- 0060 made every hold permanent. With the policy now configurable, a hold created by re-reserving an order must
-- obey the same setting: the admin's chosen period under 'timed', no expiry under 'until_closed'.

create or replace function public.reserve_online_stock(p_company uuid,p_order uuid,p_location uuid,p_variant uuid,p_quantity int,p_ttl_minutes int default 20)
returns uuid language plpgsql security definer set search_path=public as $$
declare available_qty int; reservation_id uuid; on_hand_qty int; reserved_qty int; v_hold_mode text; v_hold_minutes int;
begin
 if p_quantity<=0 or p_quantity>20 then raise exception 'INVALID_QUANTITY'; end if;
 select coalesce(hold_mode,'until_closed'), coalesce(hold_minutes,20) into v_hold_mode, v_hold_minutes
   from inventory_policy where company_id=p_company;
 select coalesce(sum(quantity_delta),0) into on_hand_qty from stock_movements where company_id=p_company and location_id=p_location and variant_id=p_variant;
 select coalesce(sum(quantity),0) into reserved_qty from stock_reservations where company_id=p_company and location_id=p_location and variant_id=p_variant and status='active' and expires_at>now();
 select greatest(0,on_hand_qty-reserved_qty-coalesce((select safety_stock from inventory_policy where company_id=p_company),0)) into available_qty;
 if available_qty<p_quantity then raise exception 'INSUFFICIENT_STOCK'; end if;
 insert into stock_reservations(company_id,order_id,location_id,variant_id,quantity,expires_at)
 values(p_company,p_order,p_location,p_variant,p_quantity,
   case when v_hold_mode='timed' then now()+make_interval(mins=>greatest(1,coalesce(v_hold_minutes,p_ttl_minutes,20))) else 'infinity'::timestamptz end)
 returning id into reservation_id;
 return reservation_id;
end $$;
