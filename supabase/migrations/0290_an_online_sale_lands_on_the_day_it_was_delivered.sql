-- 0290: an online sale lands on the day it was delivered, not the day it was ordered.
--
-- sales_unified (0106) gave a fulfilled online order `created_at` as its occurred_at, so the money arrived in the period
-- the order was placed. A report for "today" counted the orders placed today - not the ones delivered today - and a
-- report for last week changed after it had been read, because an old order delivered later landed in it.
--
-- The order's own trail already records the moment it became fulfilled (online_order_events, kind 'status', to_value
-- 'fulfilled', 0027). That moment is when the sale happened, and the order date is the fallback for an order that
-- carries no such event.

create or replace view public.sales_unified as
 SELECT 'pos'::text AS source,
    s.id,
    s.company_id,
    s.branch_id,
    s.invoice_no AS document_no,
    s.subtotal_minor,
    s.discount_minor,
    s.tax_minor,
    s.total_minor,
    s.status,
    s.occurred_at
   FROM public.sales s
UNION ALL
 SELECT 'online'::text AS source,
    o.id,
    o.company_id,
    o.branch_id,
    o.order_no AS document_no,
    o.subtotal_minor,
    0::bigint AS discount_minor,
    0::bigint AS tax_minor,
    o.total_minor,
    'posted'::text AS status,
    coalesce(f.delivered_at, o.created_at) AS occurred_at
   FROM public.online_orders o
   LEFT JOIN LATERAL (
     SELECT min(e.created_at) AS delivered_at
       FROM public.online_order_events e
      WHERE e.order_id = o.id AND e.kind = 'status' AND e.to_value = 'fulfilled'
   ) f ON true
  WHERE o.status = 'fulfilled'::text;

-- 0222 put the view behind the caller's own rows; replacing a view keeps its options, and this states it again so a
-- later reader does not have to know that.
alter view public.sales_unified set (security_invoker = on);
