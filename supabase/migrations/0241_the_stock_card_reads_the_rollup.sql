-- 0242: the stock card reads the rollup, and the customer list has the index it asks for.
--
-- admin_overview_stats read the stock card from inventory_balances, the view that re-adds the whole movement ledger on
-- every call, and called setting_number() inside a count() filter, so the low-stock threshold was looked up once per
-- balance row. The card now reads stock_balances (the rollup the movements already maintain, same on_hand) and reads
-- the threshold once. At 60,000 movements the card went from 286 ms to 9 ms; branch_availability, which re-added the
-- same ledger to answer "who has this piece", reads the rollup too (24 ms to 8 ms).
--
-- The customer screen reads the newest customers first and always hides merged rows, and the only index ordered by
-- updated_at under a different predicate, so a shop with 5,000 customers sorted the whole company for the first
-- twenty-five (12.4 ms against 0.2 ms). The partial form matches the predicate the screen already sends.

CREATE OR REPLACE FUNCTION public.admin_overview_stats(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.current_company_id(); r text := public.current_app_role()::text; b uuid := p_branch;
  f timestamptz; t timestamptz; is_admin boolean;
  s_total bigint; s_count integer; ret_total bigint; profit bigint; cov numeric; exp_total bigint;
  o_status jsonb := '{}'::jsonb; o_rev bigint := 0; o_placed bigint := 0; o_paid bigint := 0; o_unpaid integer := 0;
  st_units bigint; st_out integer; st_low integer; pend_appr integer := 0; pend_sync integer;
  v_low numeric; att_red integer; att_events integer; att_scheduled integer := 0; series jsonb; by_branch jsonb; top_models jsonb; customers_new integer;
begin
  if c is null or r is null then raise exception 'FORBIDDEN'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'INVALID_RANGE'; end if;
  if p_to - p_from > 400 then raise exception 'RANGE_TOO_LARGE'; end if;
  is_admin := r in ('super_admin','admin','accountant');
  if not is_admin then b := (select pr.branch_id from public.profiles pr where pr.id = auth.uid()); end if;
  if b is not null and not exists (select 1 from public.branches where id = b and company_id = c) then raise exception 'INVALID_BRANCH'; end if;
  f := p_from::timestamp at time zone 'Africa/Cairo';
  t := (p_to + 1)::timestamp at time zone 'Africa/Cairo';

  select count(*), coalesce(sum(total_minor), 0) into s_count, s_total from public.sales_unified
   where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b);

  select coalesce(sum(rl.refund_minor), 0) into ret_total
    from public.returns rt join public.return_lines rl on rl.return_id = rt.id join public.sales s on s.id = rt.original_sale_id
   where s.company_id = c and rt.created_at >= f and rt.created_at < t and (b is null or rt.branch_id = b);

  -- Estimated gross profit = line revenue - line discount - quantity * model cost; coverage tells how many lines had a cost.
  select coalesce(sum(sl.quantity * sl.unit_price_minor - sl.discount_minor - sl.quantity * coalesce(m.cost_minor, 0)), 0),
         coalesce(round(100.0 * count(m.cost_minor) / nullif(count(*), 0), 1), 0)
    into profit, cov
    from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
   where s.company_id = c and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b);

  -- 0221: a discount can be written in one of two places - on the invoice (a cashier's discount on the whole bill) or on
  -- the line (a discount on that item) - and the profit used to subtract only the line ones. An invoice-level discount
  -- therefore never reached it: 270 seeded invoices carry 45,314 EGP that way, and the estimated profit read that much
  -- too high. The sale-level discount is counted once per invoice, from sales, so it cannot be multiplied by the lines.
  profit := profit - coalesce((
    select sum(sa.discount_minor) from public.sales sa
     where sa.company_id = c and sa.status = 'posted' and sa.occurred_at >= f and sa.occurred_at < t
       and (b is null or sa.branch_id = b)), 0);

  -- A voided expense never left the drawer: 0207 puts the money back with its own movement, so counting the original
  -- row here would report money that was spent and then returned as money that is gone. Voided rows are excluded.
  select coalesce(sum(amount_minor), 0) into exp_total from public.expenses
   where company_id = c and created_at >= f and created_at < t and voided_at is null and (b is null or branch_id = b);

  if b is null then
    select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) into o_status
      from (select status, count(*) as n from public.online_orders where company_id = c and created_at >= f and created_at < t group by status) x;
    -- Online revenue now also sits inside the sales totals below, so this reads the same view to keep the two numbers
  -- from disagreeing on one screen: o_rev is the part already counted as a sale, o_placed is the wider pipeline.
  select coalesce(sum(total_minor), 0) into o_rev from public.sales_unified where company_id = c and source = 'online' and occurred_at >= f and occurred_at < t;
  select coalesce(sum(total_minor), 0) into o_placed from public.online_orders where company_id = c and created_at >= f and created_at < t and status <> 'cancelled';
    select coalesce(sum(total_minor), 0) into o_paid from public.online_orders where company_id = c and created_at >= f and created_at < t and payment_status = 'paid';
    select count(*) into o_unpaid from public.online_orders where company_id = c and status not in ('cancelled') and payment_status in ('unpaid','awaiting_verification') and created_at >= f and created_at < t;
  end if;

  -- An account with no branch is the online account, and the storefront sells from the online location's available
  -- (on hand minus what live orders are holding). It used to read every location on hand, which is why the card on its
  -- overview showed a number for stock it cannot sell. A branch account still reads its own branch on hand, the
  -- warehouse its own, and a company-wide admin still reads the whole company: nothing changes for them.
  v_low := greatest(1, public.setting_number('stock.low_threshold', 3) - 1);
  select coalesce(sum(case when r = 'online_manager' and b is null then sb.available_quantity else sb.on_hand end), 0),
         count(*) filter (where (case when r = 'online_manager' and b is null then sb.available_quantity else sb.on_hand end) <= 0),
         count(*) filter (where (case when r = 'online_manager' and b is null then sb.available_quantity else sb.on_hand end) between 1 and v_low)
    into st_units, st_out, st_low
    from public.stock_balances sb join public.locations l on l.id = sb.location_id
   where sb.company_id = c and l.active
     and (case when b is null and r = 'online_manager' then l.kind = 'online' else (b is null or l.branch_id = b) end);

  if r in ('super_admin','admin') then
    select count(*) into pend_appr from public.permission_grants where company_id = c and status = 'pending';
  end if;
  select count(*) into pend_sync from public.outbox where company_id = c and processed_at is null and (b is null or branch_id = b);

  select count(*) filter (where color = 'red'), count(*) into att_red, att_events from public.attendance_events
   where company_id = c and event_type in ('clock_in','clock_out')
     and occurred_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and (b is null or branch_id = b);

  -- 0216: how many people had a shift on today's weekday, so the screen can tell "nobody clocked in yet" from
  -- "today is not a working day for anyone". Without it a Friday read as a team that had all failed to show up.
  select count(*) into att_scheduled
    from public.employee_weekly_schedule ws
    join public.profiles pr on pr.id = ws.employee_id
   where pr.company_id = c and pr.active and pr.branch_id is not null
     and ws.weekday = extract(dow from (now() at time zone 'Africa/Cairo'))::int and ws.off_day = false
     and (b is null or pr.branch_id = b);

  select count(*) into customers_new from public.customers where company_id = c and created_at >= f and created_at < t;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by g.d), '[]'::jsonb) into series
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join (select (occurred_at at time zone 'Africa/Cairo')::date as d, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b) group by 1) x on x.d = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('branch_id', br.id, 'name', br.name, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by coalesce(x.total, 0) desc), '[]'::jsonb) into by_branch
    from public.branches br
    left join (select branch_id, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and status = 'posted' and occurred_at >= f and occurred_at < t group by branch_id) x on x.branch_id = br.id
   where br.company_id = c and br.active and (b is null or br.id = b)
     and br.kind <> 'online';

  select coalesce(jsonb_agg(z order by (z->>'revenue')::bigint desc), '[]'::jsonb) into top_models from (
    select jsonb_build_object('model', m.name, 'code', m.code, 'qty', sum(sl.quantity), 'revenue', sum(sl.quantity * sl.unit_price_minor - sl.discount_minor)) as z
      from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
     where s.company_id = c and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b)
     group by m.id, m.name, m.code order by sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) desc limit 5) q;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'sales', jsonb_build_object('total_minor', s_total, 'count', s_count, 'avg_ticket_minor', case when s_count > 0 then round(s_total::numeric / s_count)::bigint else 0 end,
                                'returns_minor', ret_total, 'net_minor', s_total - ret_total),
    'profit', jsonb_build_object('estimated_minor', profit, 'cost_coverage_pct', cov),
    'expenses_minor', exp_total,
    'online', jsonb_build_object('by_status', o_status, 'revenue_minor', o_rev, 'revenue_included_in_sales_minor', o_rev, 'orders_value_minor', o_placed, 'paid_minor', o_paid, 'awaiting_payment', o_unpaid),
    'stock', jsonb_build_object('units', st_units, 'out_of_stock_rows', st_out, 'low_stock_rows', st_low),
    'pending', jsonb_build_object('approvals', pend_appr, 'sync', pend_sync),
    'attendance_today', jsonb_build_object('events', att_events, 'red', att_red, 'scheduled', att_scheduled),
    'customers_new', customers_new,
    'series', series, 'by_branch', by_branch, 'top_models', top_models);
end $function$;

create or replace function public.branch_availability(p_variant uuid default null)
returns table(branch_id uuid, branch_name text, variant_id uuid, available bigint, location_id uuid, location_kind text)
language sql
stable security definer
set search_path to 'public'
as $$
  select coalesce(b.id, l.id) as branch_id,
         coalesce(b.name, l.name) as branch_name,
         sb.variant_id,
         greatest(0, sb.on_hand)::bigint as available,
         l.id as location_id,
         l.kind as location_kind
  from public.stock_balances sb
  join public.locations l on l.id = sb.location_id
  left join public.branches b on b.id = l.branch_id
  where sb.company_id = public.current_company_id()
    and l.active
    and l.kind in ('branch','main_warehouse')
    and (p_variant is null or sb.variant_id = p_variant)
    and (l.kind <> 'main_warehouse' or public.current_app_role() in ('super_admin','admin','stock_keeper'))
    and sb.on_hand > 0;
$$;

create index if not exists customers_company_created_idx
  on public.customers (company_id, created_at desc)
  where merged_into is null;
