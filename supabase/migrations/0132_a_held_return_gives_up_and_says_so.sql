-- 0132: a held return that never finds its sale ages out instead of waiting for ever.
--
-- 0120 lets a return be posted against the invoice number on the paper when its sale has not reached the cloud, and
-- 0121 links it when the sale arrives. Nothing ever gave up: a return whose sale never came stayed held, with no
-- date, no count and no one told. That is the quiet disappearance this file ends.
--
-- The rule: a held return waits `returns.held_link_days` days (a real setting, default 30, read here and nowhere else)
-- and is then marked expired, with an audit row naming the invoice number. Stock and money are not touched at expiry,
-- on purpose: the goods came back and are on the shelf, so reversing the stock movement would make the shelf disagree
-- with the room, and the cloud never booked cash for a held return, so expiring must not invent a refund. The row stays
-- as the record of the paper, and it is counted on the dashboard so it cannot go quiet.
--
-- The setting is registered here rather than only read, because a switch with no definition is a switch nobody can set.

alter table public.returns add column if not exists held_expired_at timestamptz;

insert into public.setting_definitions(company_id, key, label, value_type, min_value, max_value, default_value)
select b.company_id, 'returns.held_link_days', 'مهلة ربط المرتجع بفاتورته بالأيام', 'number', 1, 365, to_jsonb(30)
  from (select distinct company_id from public.branches) b
on conflict do nothing;

create index if not exists returns_held_idx on public.returns (branch_id, created_at) where original_sale_id is null;

create or replace function public.expire_held_returns(p_branch uuid default null)
 returns jsonb language plpgsql security definer set search_path=public
as $function$
declare c uuid := public.current_company_id(); v_days int; v_count int := 0; v_row record;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin','branch_manager') then raise exception 'FORBIDDEN'; end if;
  v_days := greatest(1, public.setting_number('returns.held_link_days', 30)::int);
  for v_row in
    select r.id, r.branch_id, r.document_no, r.original_invoice_no, r.created_at
      from public.returns r join public.branches b on b.id = r.branch_id
     where b.company_id = c and r.original_sale_id is null and r.held_expired_at is null
       and r.created_at < now() - make_interval(days => v_days)
       and (p_branch is null or r.branch_id = p_branch)
     for update of r
  loop
    update public.returns set held_expired_at = now() where id = v_row.id;
    insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
      values(c, auth.uid(), v_row.branch_id, 'return.held_expired', 'return', v_row.id::text,
             jsonb_build_object('invoiceNo', v_row.original_invoice_no, 'documentNo', v_row.document_no,
                                'heldSince', v_row.created_at, 'days', v_days));
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('expired', v_count, 'days', v_days, 'branch', p_branch);
end $function$;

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
  att_red integer; att_events integer; series jsonb; by_branch jsonb; top_models jsonb; customers_new integer;
  held_open integer := 0; held_expired integer := 0;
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
   where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b);

  select coalesce(sum(rl.refund_minor), 0) into ret_total
    from public.returns rt join public.return_lines rl on rl.return_id = rt.id join public.sales s on s.id = rt.original_sale_id
   where s.company_id = c and rt.created_at >= f and rt.created_at < t and (b is null or rt.branch_id = b);

  -- Estimated gross profit = line revenue - line discount - quantity * model cost; coverage tells how many lines had a cost.
  select coalesce(sum(sl.quantity * sl.unit_price_minor - sl.discount_minor - sl.quantity * coalesce(m.cost_minor, 0)), 0),
         coalesce(round(100.0 * count(m.cost_minor) / nullif(count(*), 0), 1), 0)
    into profit, cov
    from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
   where s.company_id = c and not s.training and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b);

  select coalesce(sum(amount_minor), 0) into exp_total from public.expenses
   where company_id = c and created_at >= f and created_at < t and (b is null or branch_id = b);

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

  select coalesce(sum(ib.on_hand), 0), count(*) filter (where ib.on_hand <= 0), count(*) filter (where ib.on_hand between 1 and greatest(1, public.setting_number('stock.low_threshold', 3) - 1))
    into st_units, st_out, st_low
    from public.inventory_balances ib join public.locations l on l.id = ib.location_id
   where ib.company_id = c and l.active and (b is null or l.branch_id = b);

  if r in ('super_admin','admin') then
    select count(*) into pend_appr from public.permission_grants where company_id = c and status = 'pending';
  end if;
  select count(*) into pend_sync from public.outbox where company_id = c and processed_at is null and (b is null or branch_id = b);

  -- A return held for an invoice that has not arrived is invisible unless it is counted: it is stock that came back and
  -- money nobody has matched to a sale. Open means still waiting; expired means the wait is over and somebody has to
  -- chase the paper. Neither number moves stock or cash; they only stop the rows from going quiet.
  select count(*) filter (where r.held_expired_at is null), count(*) filter (where r.held_expired_at is not null)
    into held_open, held_expired
    from public.returns r join public.branches br on br.id = r.branch_id
   where br.company_id = c and r.original_sale_id is null and (b is null or r.branch_id = b);

  select count(*) filter (where color = 'red'), count(*) into att_red, att_events from public.attendance_events
   where company_id = c and event_type in ('clock_in','clock_out')
     and occurred_at >= date_trunc('day', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo' and (b is null or branch_id = b);

  select count(*) into customers_new from public.customers where company_id = c and created_at >= f and created_at < t;

  select coalesce(jsonb_agg(jsonb_build_object('date', g.d::date, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by g.d), '[]'::jsonb) into series
    from generate_series(p_from, p_to, interval '1 day') g(d)
    left join (select (occurred_at at time zone 'Africa/Cairo')::date as d, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t and (b is null or branch_id = b) group by 1) x on x.d = g.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('branch_id', br.id, 'name', br.name, 'total', coalesce(x.total, 0), 'count', coalesce(x.cnt, 0)) order by coalesce(x.total, 0) desc), '[]'::jsonb) into by_branch
    from public.branches br
    left join (select branch_id, sum(total_minor) as total, count(*) as cnt from public.sales_unified
                where company_id = c and not training and status = 'posted' and occurred_at >= f and occurred_at < t group by branch_id) x on x.branch_id = br.id
   where br.company_id = c and br.active and (b is null or br.id = b);

  select coalesce(jsonb_agg(z order by (z->>'revenue')::bigint desc), '[]'::jsonb) into top_models from (
    select jsonb_build_object('model', m.name, 'code', m.code, 'qty', sum(sl.quantity), 'revenue', sum(sl.quantity * sl.unit_price_minor - sl.discount_minor)) as z
      from public.sales_unified s join public.sales_unified_lines sl on sl.sale_id = s.id and sl.source = s.source join public.variants v on v.id = sl.variant_id join public.models m on m.id = v.model_id
     where s.company_id = c and not s.training and s.status = 'posted' and s.occurred_at >= f and s.occurred_at < t and (b is null or s.branch_id = b)
     group by m.id, m.name, m.code order by sum(sl.quantity * sl.unit_price_minor - sl.discount_minor) desc limit 5) q;

  return jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'branch', b),
    'sales', jsonb_build_object('total_minor', s_total, 'count', s_count, 'avg_ticket_minor', case when s_count > 0 then s_total / s_count else 0 end,
                                'returns_minor', ret_total, 'net_minor', s_total - ret_total),
    'profit', jsonb_build_object('estimated_minor', profit, 'cost_coverage_pct', cov),
    'expenses_minor', exp_total,
    'online', jsonb_build_object('by_status', o_status, 'revenue_minor', o_rev, 'revenue_included_in_sales_minor', o_rev, 'orders_value_minor', o_placed, 'paid_minor', o_paid, 'awaiting_payment', o_unpaid),
    'stock', jsonb_build_object('units', st_units, 'out_of_stock_rows', st_out, 'low_stock_rows', st_low),
    'pending', jsonb_build_object('approvals', pend_appr, 'sync', pend_sync, 'held_returns', held_open, 'held_returns_expired', held_expired),
    'attendance_today', jsonb_build_object('events', att_events, 'red', att_red),
    'customers_new', customers_new,
    'series', series, 'by_branch', by_branch, 'top_models', top_models);
end $function$;
