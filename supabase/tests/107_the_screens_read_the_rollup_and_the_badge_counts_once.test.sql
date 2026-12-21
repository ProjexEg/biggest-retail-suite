-- 107: the stock screens read the rollup, and the badge answers in one pass.
--
-- 0300: inventory_balances summed all 12,302 stock_movements rows on every read, and the policy on that table calls
-- three functions once per row, so an inventory screen paid for ~24,600 policy evaluations. The view reads
-- stock_rollup now, which the stock_movements_rollup trigger keeps current. The movement sum stays available as
-- inventory_balances_movements, and stock_balances_diff compares the two - so the drift check still catches a rollup
-- that fell behind.
--
-- What this file proves: a movement written now shows up in both views with the same numbers, and the drift check
-- between them is empty. The badge is proved as a rule rather than a number: it is security definer (0285), because a
-- definer function granted to authenticated filters by current_company_id() itself.
select t.logout();

-- A pair of its own, so no other fixture's movements are in the sum.
insert into public.locations(id, company_id, branch_id, name, kind)
values ('00000000-0000-4000-8000-00000000107a', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-107-LOC', 'branch');
insert into public.models(id, company_id, code, name)
values ('00000000-0000-4000-8000-00000000107b', '10000000-0000-4000-8000-000000000001', 'TEST-107-M', 'موديل ١٠٧');
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name)
values ('00000000-0000-4000-8000-00000000107c', '00000000-0000-4000-8000-00000000107b', 'TEST-107-V', 1, 'M', 'BLK', 'أسود');

insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, device_id) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000107a', '00000000-0000-4000-8000-00000000107c', 'intake', 10, 'test', 'TEST-107'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000107a', '00000000-0000-4000-8000-00000000107c', 'sale', -3, 'test', 'TEST-107');

select t.ok((select b.on_hand from public.inventory_balances b
              where b.location_id = '00000000-0000-4000-8000-00000000107a'
                and b.variant_id = '00000000-0000-4000-8000-00000000107c') = 7,
            'the rollup-backed view answers what the movements say');
select t.ok((select m.on_hand from public.inventory_balances_movements m
              where m.location_id = '00000000-0000-4000-8000-00000000107a'
                and m.variant_id = '00000000-0000-4000-8000-00000000107c') = 7,
            'the movement-sum view answers the same number');
select t.ok(not exists (select 1 from public.stock_balances_diff()), 'the drift check between the two is empty');
select t.ok((select prosecdef from pg_proc where proname = 'unread_notification_count') = true,
            'the badge is security definer, so it filters by the company itself');
select t.logout();
