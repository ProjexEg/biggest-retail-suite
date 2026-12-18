-- 0217: what each product sold, where it sold, and for how much.
--
-- The reports screen has totals by branch and a top-five list of models, but no screen answers the question the
-- owner asks most: for one product, how many pieces went out, in which branch, through the till or the store, and
-- how many came back. This adds one read-only function over the views the invoice and order screens already read
-- (`sales_unified` / `sales_unified_lines`), so a figure here and a figure on an invoice cannot disagree.
--
-- Rules it keeps, all borrowed from `admin_overview_stats` so two screens cannot count differently:
--   * voided sales are not sales (status = 'posted');
--   * a day is a Cairo day;
--   * a return counts on the day it was recorded, and only when it is linked to its sale - a held return has no
--     sale to net against and no refund booked, so it is not subtracted here either.
--
-- What a line is worth: a till can discount the whole invoice, and that discount is stored on the sale, not on the
-- lines, so a line priced at its own price would leave the product figures higher than the invoice total. The
-- invoice's money (subtotal - discount) is shared across its lines by their own value, and the few piastres that
-- do not divide are given to the largest lines, so a product's figure and the invoice it came from add up exactly.
-- The value is before tax, which is zero in this company's invoices.

create or replace function public.admin_product_sales(p_from date, p_to date, p_branch uuid default null)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare
  c uuid := public.current_company_id();
  r text := public.current_app_role()::text;
  b uuid := p_branch;
  f timestamptz;
  t timestamptz;
  is_admin boolean;
  v_columns jsonb;
  v_body jsonb;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  is_admin := r in ('super_admin','admin','accountant');
  if not is_admin then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  if b is not null and not exists (select 1 from public.branches where id = b and company_id = c) then
    raise exception 'INVALID_BRANCH';
  end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';

  -- Every branch that is open, plus any branch that still has a figure in this range: the closed main branch keeps
  -- its invoices. The online row is a column like any other; the screen is what calls it the store.
  with places as (
    select br.id, br.name, br.kind
      from public.branches br
     where br.company_id = c
       and (b is null or br.id = b)
       and (br.active
            or exists (select 1 from public.sales_unified s
                        where s.company_id = c and s.branch_id = br.id and s.status = 'posted'
                          and s.occurred_at >= f and s.occurred_at < t)
            or exists (select 1 from public.returns rt
                        where rt.branch_id = br.id and rt.created_at >= f and rt.created_at < t))
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind)
                            order by (kind = 'online'), name), '[]'::jsonb)
    into v_columns
    from places;

  with lines as (
    select s.id as sale_id, s.source, s.branch_id, sl.variant_id, sl.quantity,
           (sl.quantity * sl.unit_price_minor - sl.discount_minor) as weight,
           (s.subtotal_minor - s.discount_minor) as invoice_money,
           sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) over (partition by s.id, s.source) as invoice_weight
      from public.sales_unified s
      join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source
     where s.company_id = c and s.status = 'posted'
       and s.occurred_at >= f and s.occurred_at < t
       and (b is null or s.branch_id = b)
  ),
  share as (
    select l.*,
           case when invoice_weight <> 0
                then floor(weight::numeric * invoice_money / invoice_weight)
                else weight end as base_share,
           row_number() over (partition by sale_id, source order by weight desc, variant_id) as share_order
      from lines l
  ),
  sold as (
    select sale_id, source, branch_id, variant_id, quantity,
           base_share + case when invoice_weight <> 0 and share_order <= invoice_money - sum(base_share) over (partition by sale_id, source) then 1 else 0 end as revenue_minor
      from share
  ),
  sent_back as (
    select rt.branch_id, rl.variant_id, rl.quantity, rl.refund_minor
      from public.returns rt
      join public.return_lines rl on rl.return_id = rt.id
      join public.sales s on s.id = rt.original_sale_id
     where s.company_id = c and rt.created_at >= f and rt.created_at < t
       and (b is null or rt.branch_id = b)
  ),
  movement as (
    select variant_id, branch_id, quantity as sold_qty, revenue_minor, 0 as returned_qty, 0::bigint as refund_minor from sold
    union all
    select variant_id, branch_id, 0, 0::bigint, quantity, refund_minor from sent_back
  ),
  per_branch as (
    select variant_id, branch_id,
           sum(sold_qty) as qty, sum(revenue_minor) as revenue_minor,
           sum(returned_qty) as returned_qty, sum(refund_minor) as refund_minor
      from movement
     group by variant_id, branch_id
  ),
  per_variant as (
    select variant_id,
           sum(qty) as qty, sum(revenue_minor) as revenue_minor,
           sum(returned_qty) as returned_qty, sum(refund_minor) as refund_minor,
           jsonb_object_agg(branch_id::text, jsonb_build_object(
             'qty', qty, 'revenue_minor', revenue_minor,
             'returned_qty', returned_qty, 'refunds_minor', refund_minor)) as cells
      from per_branch
     group by variant_id
  ),
  model_branch as (
    select v.model_id, pb.branch_id,
           sum(pb.qty) as qty, sum(pb.revenue_minor) as revenue_minor,
           sum(pb.returned_qty) as returned_qty, sum(pb.refund_minor) as refund_minor
      from per_branch pb join public.variants v on v.id = pb.variant_id
     group by v.model_id, pb.branch_id
  ),
  model_cells as (
    select model_id, jsonb_object_agg(branch_id::text, jsonb_build_object(
             'qty', qty, 'revenue_minor', revenue_minor,
             'returned_qty', returned_qty, 'refunds_minor', refund_minor)) as cells
      from model_branch
     group by model_id
  ),
  model_totals as (
    select v.model_id,
           sum(pv.qty) as qty, sum(pv.revenue_minor) as revenue_minor,
           sum(pv.returned_qty) as returned_qty, sum(pv.refund_minor) as refund_minor,
           jsonb_agg(jsonb_build_object(
             'id', v.id, 'sku', v.sku, 'size', v.size, 'color', v.color_name,
             'qty', pv.qty, 'returned_qty', pv.returned_qty, 'net_qty', pv.qty - pv.returned_qty,
             'revenue_minor', pv.revenue_minor, 'returns_minor', pv.refund_minor,
             'net_minor', pv.revenue_minor - pv.refund_minor, 'cells', pv.cells)
             order by (pv.revenue_minor - pv.refund_minor) desc) as variants
      from per_variant pv join public.variants v on v.id = pv.variant_id
     group by v.model_id
  ),
  totals as (
    select coalesce((select sum(quantity) from sold), 0) as qty,
           coalesce((select sum(quantity) from sent_back), 0) as returned_qty,
           coalesce((select sum(revenue_minor) from sold), 0) as revenue_minor,
           coalesce((select sum(refund_minor) from sent_back), 0) as returns_minor,
           (select count(distinct sale_id) from sold where source = 'pos') as invoices,
           (select count(distinct sale_id) from sold where source = 'online') as orders,
           (select count(distinct v.model_id) from sold s join public.variants v on v.id = s.variant_id) as products
  )
  select jsonb_build_object(
           'rows', coalesce((select jsonb_agg(jsonb_build_object(
                       'id', m.id, 'name', m.name, 'code', m.code,
                       'qty', mt.qty, 'returned_qty', mt.returned_qty, 'net_qty', mt.qty - mt.returned_qty,
                       'revenue_minor', mt.revenue_minor, 'returns_minor', mt.refund_minor,
                       'net_minor', mt.revenue_minor - mt.refund_minor,
                       'cells', mc.cells, 'variants', mt.variants)
                       order by (mt.revenue_minor - mt.refund_minor) desc)
                     from model_totals mt
                     join public.models m on m.id = mt.model_id
                     join model_cells mc on mc.model_id = mt.model_id), '[]'::jsonb),
           'totals', jsonb_build_object(
                       'qty', totals.qty, 'returned_qty', totals.returned_qty,
                       'net_qty', totals.qty - totals.returned_qty,
                       'revenue_minor', totals.revenue_minor, 'returns_minor', totals.returns_minor,
                       'net_minor', totals.revenue_minor - totals.returns_minor,
                       'invoices', totals.invoices, 'orders', totals.orders, 'products', totals.products))
    into v_body
    from totals;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'totals', v_body->'totals',
    'columns', v_columns,
    'rows', v_body->'rows');
end $function$;

revoke all on function public.admin_product_sales(date,date,uuid) from public, anon;
grant execute on function public.admin_product_sales(date,date,uuid) to authenticated;
