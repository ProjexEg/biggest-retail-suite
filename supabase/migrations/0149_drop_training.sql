-- 0149: the training concept leaves.
--
-- sales.training existed so a demo invoice could be rung and then hidden from the reports. The owner does not want a
-- test/real distinction at all: one dataset, nothing flagged. The three training invoices were deleted, so the column
-- holds nothing. The sales_unified view selects it, so the view is recreated without it first, then the column goes.

drop view public.sales_unified;

alter table public.sales drop column training;

create view public.sales_unified as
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
   FROM sales s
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
   FROM online_orders o
  WHERE o.status = 'fulfilled'::text;
