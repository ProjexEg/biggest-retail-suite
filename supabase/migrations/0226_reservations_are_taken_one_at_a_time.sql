-- 0226_reservations_are_taken_one_at_a_time.sql
-- A hold is a promise of a physical unit, and two promises must never be taken against one unit.
--
-- reserve_online_stock read the available quantity and then inserted the hold, with nothing between the read and the
-- write to stop a second call reading the same figure. Two holds taken at the same moment (an admin re-reserving two
-- orders whose last unit is the same, or any future caller of this function) both saw one unit available and both
-- succeeded: the shop had promised the same shirt twice and only found out at packing time.
--
-- The lock is the one the storefront's own order path already takes (company + variant), so a hold and an order can
-- never pass each other either: whichever arrives second sees the first one's rows and refuses or takes what is left.
create or replace function public.reserve_online_stock(p_company uuid,p_order uuid,p_location uuid,p_variant uuid,p_quantity int,p_ttl_minutes int default 20)
returns uuid language plpgsql security definer set search_path=public as $$
declare available_qty int; reservation_id uuid; on_hand_qty int; reserved_qty int; v_hold_mode text; v_hold_minutes int;
begin
 if p_quantity<=0 or p_quantity>20 then raise exception 'INVALID_QUANTITY'; end if;
 -- One variant is decided one call at a time: the availability read and the hold below belong to the same decision.
 perform pg_advisory_xact_lock(hashtextextended(p_company::text||p_variant::text,19));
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
revoke all on function public.reserve_online_stock(uuid, uuid, uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_online_stock(uuid, uuid, uuid, uuid, integer, integer) to service_role;
