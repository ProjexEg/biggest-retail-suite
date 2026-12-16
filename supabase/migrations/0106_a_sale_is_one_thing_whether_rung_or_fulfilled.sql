-- 0106 — one place to read a sale, whether it was rung on a till or fulfilled online.
--
-- Online orders are not sales rows today: a fulfilled order writes stock movements and nothing else, so the sales and
-- profit reports miss online trade entirely. Rather than write sales rows (which would change the ledger the shop
-- reconciles against), this is a read-only union. A wrong view can be fixed by editing a view.
create or replace view public.sales_unified as
select 'pos'::text as source, s.id, s.company_id, s.branch_id, s.invoice_no as document_no,
       s.subtotal_minor, s.discount_minor, s.tax_minor, s.total_minor, s.training, s.status, s.occurred_at
from public.sales s
union all
select 'online'::text, o.id, o.company_id, null::uuid, o.order_no,
       o.subtotal_minor, 0::bigint, 0::bigint, o.total_minor, false, 'posted'::text, o.created_at
from public.online_orders o
where o.status = 'fulfilled';

create or replace view public.sales_unified_lines as
select 'pos'::text as source, sl.sale_id, sl.id as line_id, sl.variant_id, sl.quantity,
       sl.unit_price_minor, sl.discount_minor, sl.product_name, sl.color_name, sl.size_label,
       m.cost_minor, (m.cost_minor is not null) as has_cost
from public.sale_lines sl
join public.sales s on s.id = sl.sale_id
left join public.variants v on v.id = sl.variant_id
left join public.models m on m.id = v.model_id
union all
select 'online'::text, ol.order_id, ol.id, ol.variant_id, ol.quantity,
       ol.unit_price_minor, 0::bigint, null::text, null::text, null::text,
       m.cost_minor, (m.cost_minor is not null) as has_cost
from public.online_order_lines ol
join public.online_orders o on o.id = ol.order_id
left join public.variants v on v.id = ol.variant_id
left join public.models m on m.id = v.model_id
where o.status = 'fulfilled';

grant select on public.sales_unified, public.sales_unified_lines to authenticated;
