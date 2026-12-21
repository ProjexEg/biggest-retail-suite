-- Rollback for 0290: an online sale goes back to the day the order was placed.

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
    o.created_at AS occurred_at
   FROM public.online_orders o
  WHERE o.status = 'fulfilled'::text;

alter view public.sales_unified set (security_invoker = on);
