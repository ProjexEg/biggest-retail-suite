-- 97: a price, a size or a cost is changed by the catalogue permission, not by anyone signed in.
--
-- Before 0289, models and variants carried a company check and nothing else on writes, so a cashier could rewrite a
-- product's cost (the profit is computed from it) or a variant's price (what the shop charges) with the publishable key.
--
-- This file asks four accounts for the same three writes: a cashier and a stock keeper are refused, an admin and the
-- super admin are allowed, and a custom role that carries catalog.manage - the "social" role a shop gives to whoever
-- keeps the pictures - is allowed on the product and its sizes but not on the costs.
select t.logout();

insert into public.models(id, company_id, code, name, cost_minor) values
  ('00000000-0000-4000-8000-00000000097a', '10000000-0000-4000-8000-000000000001', 'TEST-97', 'منتج ٩٧', 5000);
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name, price_minor) values
  ('00000000-0000-4000-8000-00000000097b', '00000000-0000-4000-8000-00000000097a', 'TEST-97-A', 1, 'L', 'BLK', 'أسود', 12000);
insert into public.variant_costs(variant_id, company_id, branch_id, cost_minor) values
  ('00000000-0000-4000-8000-00000000097b', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 5000);

-- The cashier at the till.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
with changed as (update public.models set cost_minor = 1 where id = '00000000-0000-4000-8000-00000000097a' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a cashier cannot change a product cost');
with changed as (update public.variants set price_minor = 1 where id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a cashier cannot change a size price');
with changed as (update public.variant_costs set cost_minor = 1 where variant_id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a cashier cannot change a variant cost');
select t.ok((select cost_minor from public.models where id = '00000000-0000-4000-8000-00000000097a') = 5000, 'the product cost kept its value');

-- The stock keeper, who receives deliveries but does not price them.
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
with changed as (update public.models set cost_minor = 2 where id = '00000000-0000-4000-8000-00000000097a' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a stock keeper cannot change a product cost');
with changed as (update public.variants set price_minor = 2 where id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 0, 'a stock keeper cannot change a size price');

-- A company role of its own that carries catalog.manage, the way the shop's picture keeper is set up.
insert into public.roles(id, company_id, key, name_ar) values
  ('00000000-0000-4000-8000-00000000097c', '10000000-0000-4000-8000-000000000001', 'social97', 'مسؤول الصور ٩٧');
insert into public.role_permission_sets(role_id, permission, allowed) values
  ('00000000-0000-4000-8000-00000000097c', 'catalog.manage', true);
insert into auth.users(id, email) values ('aaaaaaaa-0000-4000-8000-00000000097d', 'social97@test.local');
insert into public.profiles(id, company_id, full_name, role, custom_role_id) values
  ('aaaaaaaa-0000-4000-8000-00000000097d', '10000000-0000-4000-8000-000000000001', 'Social 97', 'cashier', '00000000-0000-4000-8000-00000000097c');

select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-00000000097d');
with changed as (update public.models set name = 'منتج ٩٧ بصورة جديدة' where id = '00000000-0000-4000-8000-00000000097a' returning 1)
  select t.ok((select count(*) from changed) = 1, 'a custom role carrying catalog.manage changes the product');
with changed as (update public.variants set price_minor = 13000 where id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 1, 'and its sizes');
with changed as (update public.variant_costs set cost_minor = 6000 where variant_id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 0, 'but not the cost, which stays with the office');

-- The office.
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
with changed as (update public.models set cost_minor = 5200 where id = '00000000-0000-4000-8000-00000000097a' returning 1)
  select t.ok((select count(*) from changed) = 1, 'an admin changes the product cost');
with changed as (update public.variant_costs set cost_minor = 5200 where variant_id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 1, 'and the variant cost');
with changed as (update public.variants set price_minor = 14000 where id = '00000000-0000-4000-8000-00000000097b' returning 1)
  select t.ok((select count(*) from changed) = 1, 'and a size price');

select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
with changed as (update public.models set cost_minor = 5300 where id = '00000000-0000-4000-8000-00000000097a' returning 1)
  select t.ok((select count(*) from changed) = 1, 'the super admin changes the product cost');
select t.logout();
