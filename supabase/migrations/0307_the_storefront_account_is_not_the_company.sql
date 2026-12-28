-- 0307: the product-sales report is not the storefront account's company report.
--
-- 0217 (and 0281 after it) resolve a non-admin's branch from the profile and then filter with
-- `(b is null or col = b)`. An online manager has no branch_id, so `b` stayed null and every filter read as
-- "all branches": the storefront account was handed a column for each branch of the company. 0303 closed exactly
-- this shape in `admin_overview_stats` and 0304 gave the server operator its company view back; this migration
-- carries the same rule to the one report that was missed.
--
-- One line added: a non-admin with no branch is refused, except the server operator, whose company-wide read is
-- deliberate (0304). Nothing else in the body changes - admins, the accountant, and every account with a branch
-- take the same path they took before.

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
  -- 0307: a non-admin with no branch is the online (or server) account. Every aggregate below carries
  -- `(b is null or col = b)`, which a null branch reads as "all branches" - so the storefront account was
  -- handed the whole company's product report. 0303/0304 settled this for the overview: a branchless
  -- non-admin reads its own channel there, and the server operator keeps the company view. Here there is no
  -- online-only path to fall into, so the report is closed to that account until one exists.
  if not is_admin and b is null and r <> 'server_operator' then raise exception 'FORBIDDEN'; end if;
  if b is not null and not exists (select 1 from public.branches where id = b and company_id = c) then
    raise exception 'INVALID_BRANCH';
  end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';

  -- Every branch that is open, plus any branch that still has a figure in this range: the closed main branch keeps
  -- its invoices. The online channel is NOT a column of its own: a piece sold there left a warehouse shelf, and the
  -- shop reads that as one place - «المخزن/أونلاين» - beside its branches, which is how the owner counts it.
  with places as (
    select br.id, br.name, br.kind
      from public.branches br
     where br.company_id = c
       and (b is null or br.id = b)
       and br.kind <> 'online'
       and (br.active
            or exists (select 1 from public.sales_unified s
                        where s.company_id = c and s.branch_id = br.id and s.status = 'posted'
                          and s.occurred_at >= f and s.occurred_at < t)
            or exists (select 1 from public.returns rt
                        where rt.branch_id = br.id and rt.created_at >= f and rt.created_at < t))
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id::text, 'name', name, 'kind', kind) order by name), '[]'::jsonb)
         || jsonb_build_array(jsonb_build_object('id', 'warehouse', 'name', 'المخزن/أونلاين', 'kind', 'warehouse'))
    into v_columns
    from places;

  with lines as (
    select s.id as sale_id, s.source, s.branch_id, sl.variant_id, sl.quantity,
           -- Where the piece actually left from. The movement names the shelf, so a sale rung at a branch counts on
           -- that branch and an online order counts on the shelf it was taken from - the warehouse/online column. A
           -- sale with no movement to read (an old row) falls back to the branch it was rung on.
           coalesce(
             (select case when loc.kind in ('online', 'main_warehouse') then 'warehouse' else s.branch_id::text end
                from public.stock_movements sm
                join public.locations loc on loc.id = sm.location_id
               where sm.reference_id = s.id
                 and sm.reference_type = case s.source when 'online' then 'online_order' else 'sale' end
                 and sm.variant_id = sl.variant_id
                 and sm.quantity_delta < 0
               order by sm.created_at
               limit 1),
             case when exists (select 1 from public.branches br where br.id = s.branch_id and br.kind = 'online')
                  then 'warehouse' else s.branch_id::text end) as place,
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
    select sale_id, source, branch_id, place, variant_id, quantity,
           base_share + case when invoice_weight <> 0 and share_order <= invoice_money - sum(base_share) over (partition by sale_id, source) then 1 else 0 end as revenue_minor
      from share
  ),
  sent_back as (
    select case when exists (select 1 from public.branches br where br.id = rt.branch_id and br.kind = 'online')
                then 'warehouse' else rt.branch_id::text end as place,
           rl.variant_id, rl.quantity, rl.refund_minor
      from public.returns rt
      join public.return_lines rl on rl.return_id = rt.id
      join public.sales s on s.id = rt.original_sale_id
     where s.company_id = c and rt.created_at >= f and rt.created_at < t
       and (b is null or rt.branch_id = b)
  ),
  movement as (
    select variant_id, place, quantity as sold_qty, revenue_minor, 0 as returned_qty, 0::bigint as refund_minor from sold
    union all
    select variant_id, place, 0, 0::bigint, quantity, refund_minor from sent_back
  ),
  per_branch as (
    select variant_id, place,
           sum(sold_qty) as qty, sum(revenue_minor) as revenue_minor,
           sum(returned_qty) as returned_qty, sum(refund_minor) as refund_minor
      from movement
     group by variant_id, place
  ),
  per_variant as (
    select variant_id,
           sum(qty) as qty, sum(revenue_minor) as revenue_minor,
           sum(returned_qty) as returned_qty, sum(refund_minor) as refund_minor,
           jsonb_object_agg(place, jsonb_build_object(
             'qty', qty, 'revenue_minor', revenue_minor,
             'returned_qty', returned_qty, 'refunds_minor', refund_minor)) as cells
      from per_branch
     group by variant_id
  ),
  model_branch as (
    select v.model_id, pb.place,
           sum(pb.qty) as qty, sum(pb.revenue_minor) as revenue_minor,
           sum(pb.returned_qty) as returned_qty, sum(pb.refund_minor) as refund_minor
      from per_branch pb join public.variants v on v.id = pb.variant_id
     group by v.model_id, pb.place
  ),
  model_cells as (
    select model_id, jsonb_object_agg(place, jsonb_build_object(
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
