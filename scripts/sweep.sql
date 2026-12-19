-- A post-deploy sweep: for each role, ask the function a screen calls and check the number it answers against an
-- independent query over the same tables. Run it as
--
--   psql -v ON_ERROR_STOP=1 -f scripts/sweep.sql
--
-- inside a transaction that is rolled back at the end (the runner does that), against a database built from the
-- migrations or read-only against production. Scenarios that need a write are wrapped in a sub-block that is rolled
-- back before the result row is written, so the sweep leaves nothing behind.

create temp table sweep_results(
  n serial, role text, screen text, shown text, from_sql text, verdict text
);

create or replace function pg_temp.check(p_role text, p_screen text, p_shown text, p_expected text) returns void
language plpgsql as $$
begin
  insert into sweep_results(role, screen, shown, from_sql, verdict)
  values (p_role, p_screen, p_shown, p_expected,
          case when p_shown is not distinct from p_expected then 'PASS' else 'FAIL' end);
end $$;

create or replace function pg_temp.failed(p_role text, p_screen text, p_error text) returns void
language plpgsql as $$
begin
  insert into sweep_results(role, screen, shown, from_sql, verdict)
  values (p_role, p_screen, p_error, '-', 'ERROR');
end $$;

-- 0) the material the checks need: one variant, one posted cash sale, one open shift, one worked day. It lives inside
--    the caller's transaction and disappears with the rollback.
do $$
declare v uuid := 'ee000000-0000-4000-8000-000000000201'; m uuid := 'ee000000-0000-4000-8000-000000000202';
        s uuid := 'ee000000-0000-4000-8000-000000000203'; sh uuid := 'ee000000-0000-4000-8000-000000000204';
begin
  insert into public.models(id, company_id, code, name, base_price_minor)
    values (m, '10000000-0000-4000-8000-000000000001', 'SWEEP', 'Sweep model', 10000);
  insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name)
    values (v, m, 'SWEEP-M', '1', 'M', 'BLK', 'اسود');
  insert into public.sales(id, company_id, branch_id, device_id, invoice_no, subtotal_minor, discount_minor, tax_minor,
                           total_minor, paid_minor, status, occurred_at)
    values (s, '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'console', 'SWEEP-INV-1',
            10000, 0, 0, 10000, 10000, 'posted', now() - interval '1 hour');
  insert into public.sale_lines(sale_id, variant_id, quantity, unit_price_minor) values (s, v, 2, 5000);
  insert into public.sale_payments(sale_id, method, amount_minor) values (s, 'cash', 10000);
  insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
    values (sh, '20000000-0000-4000-8000-000000000001', 'console', 'aaaaaaaa-0000-4000-8000-000000000004',
            now() - interval '2 hours', 50000);
  insert into public.attendance_events(id, company_id, branch_id, employee_id, device_id, event_type, occurred_at, clock_source, points)
    values ('ee000000-0000-4000-8000-000000000205','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000004','console','clock_in', now() - interval '2 hours','branch-pos',1),
           ('ee000000-0000-4000-8000-000000000206','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000004','console','clock_out', now() - interval '1 hour','branch-pos',1);
end $$;

-- 1) admin — the dashboard's sales figure is the posted sales in the range.
do $$
declare shown text; expect text; c uuid := '10000000-0000-4000-8000-000000000001';
begin
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  select public.admin_overview_stats((now() at time zone 'Africa/Cairo')::date - 30,
                                     (now() at time zone 'Africa/Cairo')::date)->'sales'->>'total_minor' into shown;
  select coalesce(sum(total_minor),0)::text into expect
    from public.sales where company_id = c and status = 'posted'
     and occurred_at >= ((now() at time zone 'Africa/Cairo')::date - 30)::timestamp at time zone 'Africa/Cairo';
  perform pg_temp.check('admin', 'dashboard: sales total', shown, expect);
end $$;

-- 2) admin — the cashbox screen's balance for each box is the sum of its movements.
do $$
declare r record;
begin
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  for r in select * from public.admin_cashbox_balances() loop
    perform pg_temp.check('admin', 'cashboxes: ' || r.cashbox_name, r.balance_minor::text,
      (select coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor
                                     when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor
                                     when 'closing_adjustment' then m.amount_minor else -m.amount_minor end),0)::text
         from public.cashbox_movements m where m.cashbox_id = r.cashbox_id));
  end loop;
end $$;

-- 3) stock keeper — a delivery's stock movement is exactly the quantity it received, on the branch location.
do $$
declare before_q bigint; after_q bigint; res jsonb; err text;
begin
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}', true);
  select public.on_hand_at('30000000-0000-4000-8000-000000000002', 'ee000000-0000-4000-8000-000000000201') into before_q;
  begin
    res := public.console_post_delivery('20000000-0000-4000-8000-000000000001', 'SWEEP-DEL-1', 'مورد', now(),
      jsonb_build_array(jsonb_build_object('variantId', 'ee000000-0000-4000-8000-000000000201', 'quantity', 5, 'unitCostMinor', 1000)));
    select public.on_hand_at('30000000-0000-4000-8000-000000000002', 'ee000000-0000-4000-8000-000000000201') into after_q;
    raise exception 'sweep rollback';
  exception when others then
    err := sqlerrm;
  end;
  if err = 'sweep rollback' then
    perform pg_temp.check('stock', 'delivery: shelf after receiving 5', (after_q - before_q)::text, '5');
  else
    perform pg_temp.failed('stock', 'delivery: shelf after receiving 5', err);
  end if;
end $$;

-- 4) branch — a return's refund on the drawer equals the refund written on its lines.
do $$
declare ret uuid; shown bigint; expect bigint; err text;
begin
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}', true);
  begin
    ret := public.post_sale_return('ee000000-0000-4000-8000-000000000203', 'SWEEP-RET-1', 'sweep',
      jsonb_build_array(jsonb_build_object('variantId', 'ee000000-0000-4000-8000-000000000201', 'quantity', 1)));
    select coalesce(sum(amount_minor),0) into shown from public.cashbox_movements where reference_id = ret and kind = 'refund';
    select coalesce(sum(refund_minor),0) into expect from public.return_lines where return_id = ret;
    raise exception 'sweep rollback';
  exception when others then
    err := sqlerrm;
  end;
  if err = 'sweep rollback' then
    perform pg_temp.check('branch', 'return: drawer refund', shown::text, expect::text);
  else
    perform pg_temp.failed('branch', 'return: drawer refund', err);
  end if;
end $$;

-- 5) branch — closing a shift on one device expects every cash sale of the branch (0271), not only that device's.
do $$
declare shown bigint; expect bigint; opened timestamptz; err text;
begin
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  select opened_at into opened from public.cash_shifts where id = 'ee000000-0000-4000-8000-000000000204';
  begin
    perform public.close_cash_shift('ee000000-0000-4000-8000-000000000204', 0);
    select expected_cash_minor into shown from public.cash_shifts where id = 'ee000000-0000-4000-8000-000000000204';
    raise exception 'sweep rollback';
  exception when others then
    err := sqlerrm;
  end;
  if err <> 'sweep rollback' then
    perform pg_temp.failed('branch', 'shift close: expected cash', err);
    return;
  end if;
  select 50000
       + coalesce((select sum(sp.amount_minor) from public.sale_payments sp join public.sales s on s.id = sp.sale_id
                    where s.branch_id = '20000000-0000-4000-8000-000000000001' and sp.method = 'cash' and s.occurred_at >= opened), 0)
       + coalesce((select sum(m.amount_minor) from public.cashbox_movements m join public.cashboxes cb on cb.id = m.cashbox_id
                    where cb.branch_id = '20000000-0000-4000-8000-000000000001' and m.kind in ('income','transfer_in') and m.created_at >= opened), 0)
       - coalesce((select sum(m.amount_minor) from public.cashbox_movements m join public.cashboxes cb on cb.id = m.cashbox_id
                    where cb.branch_id = '20000000-0000-4000-8000-000000000001' and m.kind in ('refund','expense','transfer_out') and m.created_at >= opened), 0)
    into expect;
  perform pg_temp.check('branch', 'shift close: expected cash', shown::text, expect::text);
end $$;

-- 6) attendance — one worked day is one day (0272).
do $$
declare shown int; expect int;
begin
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);
  select green_count + blue_count + red_count into shown
    from public.attendance_month_report(extract(year from now() at time zone 'Africa/Cairo')::int,
                                        extract(month from now() at time zone 'Africa/Cairo')::int)
   where employee_id = 'aaaaaaaa-0000-4000-8000-000000000004';
  select count(*)::int into expect from (
    select distinct coalesce(
             (select max(i.occurred_at) from public.attendance_events i
               where i.employee_id = e.employee_id and i.event_type = 'clock_in' and i.occurred_at <= e.occurred_at)
             at time zone 'Africa/Cairo', e.occurred_at at time zone 'Africa/Cairo')::date as work_date
      from public.attendance_events e
     where e.employee_id = 'aaaaaaaa-0000-4000-8000-000000000004'
       and e.event_type in ('clock_in','clock_out')
  ) d;
  perform pg_temp.check('attendance', 'report: worked days', shown::text, expect::text);
end $$;

select n, role, screen, shown, from_sql, verdict from sweep_results order by n;
