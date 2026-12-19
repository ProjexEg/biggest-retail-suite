-- 61: a branch reads the shelf it is standing at, and the quota it was given.
--
-- The fixtures have two branches and no shelf, so this file lays one down: a location per branch, the warehouse, one
-- variant and a movement on each shelf. Everything it writes is rolled back with the rest of the run.

insert into public.locations(id, company_id, branch_id, name, kind) values
  ('30000000-0000-4000-8000-0000000000b1', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'مخزون الفرع الأول', 'branch'),
  ('30000000-0000-4000-8000-0000000000b2', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'مخزون الفرع الثاني', 'branch'),
  ('30000000-0000-4000-8000-0000000000c1', '10000000-0000-4000-8000-000000000001', null, 'المخزن الرئيسي', 'main_warehouse')
on conflict do nothing;

insert into public.models(id, company_id, code, name) values
  ('40000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001', 'T-SEC-1', 'تي شيرت الاختبار')
on conflict do nothing;

insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('50000000-0000-4000-8000-0000000000a1', '40000000-0000-4000-8000-0000000000a1', 'T-SEC-1-BLK-M', 1, 'M', 'BLK', 'أسود')
on conflict do nothing;

insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta) values
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-0000000000b1', '50000000-0000-4000-8000-0000000000a1', 'intake', 5),
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-0000000000b2', '50000000-0000-4000-8000-0000000000a1', 'intake', 7),
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-0000000000c1', '50000000-0000-4000-8000-0000000000a1', 'intake', 35);

insert into public.branch_offline_quotas(branch_id, variant_id, allocated, valid_until) values
  ('20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-0000000000a1', 3, now() + interval '1 day'),
  ('20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-0000000000a1', 4, now() + interval '1 day');

select t.logout();

-- B1: the branch reads its own shelf.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000b1', '50000000-0000-4000-8000-0000000000a1') = 5, 'a branch reads its own shelf');

-- B2: and not the shelf next door, nor the warehouse's. This is the rule the owner stated: own stock, other branches'
-- availability, never the warehouse.
select t.fails($$select public.on_hand_at('30000000-0000-4000-8000-0000000000b2', '50000000-0000-4000-8000-0000000000a1')$$, 'FORBIDDEN_LOCATION', 'a branch cannot read another branch''s shelf');
select t.fails($$select public.on_hand_at('30000000-0000-4000-8000-0000000000c1', '50000000-0000-4000-8000-0000000000a1')$$, 'FORBIDDEN_LOCATION', 'a branch cannot read the warehouse shelf');

-- B3: the till is the same account as its branch.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000b1', '50000000-0000-4000-8000-0000000000a1') = 5, 'a cashier reads the branch shelf');
select t.fails($$select public.on_hand_at('30000000-0000-4000-8000-0000000000c1', '50000000-0000-4000-8000-0000000000a1')$$, 'FORBIDDEN_LOCATION', 'a cashier cannot read the warehouse shelf');

-- B4: the office still reads every shelf, and the warehouse keeper reads the warehouse.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000c1', '50000000-0000-4000-8000-0000000000a1') = 35, 'an admin reads the warehouse shelf');
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000c1', '50000000-0000-4000-8000-0000000000a1') = 35, 'a stock keeper reads the warehouse shelf');

-- B5: a location outside the company is not a location.
select t.fails($$select public.on_hand_at('30000000-0000-4000-8000-0000000000ff', '50000000-0000-4000-8000-0000000000a1')$$, 'LOCATION_NOT_FOUND', 'an unknown location is refused rather than answered with zero');

-- B7: the till's sync path arrives with no session at all - the API worker and the local server hold the service key and
-- ask nothing about a person. A check on a person must not run for them: the first version of this migration raised
-- LOCATION_NOT_FOUND there, which stopped the offline count, the delivery and the supplier return.
select t.logout();
select set_config('role', 'service_role', true);
select t.ok(public.on_hand_at('30000000-0000-4000-8000-0000000000c1', '50000000-0000-4000-8000-0000000000a1') = 35, 'the service key reads the warehouse shelf with no session');
select t.ok((public.apply_stock_counted(
    '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-0000000000b1', 'device-sec-1',
    jsonb_build_object('countId', gen_random_uuid(), 'reason', 'جرد الاختبار', 'lines',
      jsonb_build_array(jsonb_build_object('variantId', '50000000-0000-4000-8000-0000000000a1', 'expected', 5, 'counted', 5, 'delta', 0)))
  ))->>'applied' = 'true', 'the offline count still applies with no session');
select set_config('role', 'postgres', true);
select t.logout();

-- B6: the offline quota belongs to the branch it was given to.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) from public.branch_offline_quotas) = 1, 'a branch reads one quota, its own');
select t.ok((select branch_id from public.branch_offline_quotas limit 1) = '20000000-0000-4000-8000-000000000001', 'and it is the branch it stands in');
select t.login('aaaaaaaa-0000-4000-8000-000000000006');
select t.ok((select count(*) from public.branch_offline_quotas) = 1, 'a cashier in the other branch reads one quota');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.branch_offline_quotas) = 2, 'the office reads both');

select t.logout();
