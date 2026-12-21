-- 97: a product, a size and a cost answer to the catalogue permission.
--
-- 0270 already put catalog.manage on the write policies of models and variants, and this database grants authenticated
-- no write on those tables at all, so a direct PATCH was refused twice over. 0289 states the same rule as restrictive
-- policies, so a later permissive policy cannot quietly widen it, and keeps variant_costs on the two office roles that
-- may already read it.
--
-- What this file proves is the gate itself, and the door the console really uses:
--   the permission, role by role (a cashier does not carry it, the three that do answer true, and a company's own role
--   carries it through role_permission_sets), the create function refusing a cashier, and the nine locks being in place.
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok(public.has_permission('catalog.manage') = false, 'a cashier does not carry catalog.manage');
select t.fails($$select public.create_model_with_variants('TEST-97-C','منتج ٩٧ كاشير',12000,null,null,'[{"size":"L","colorName":"أسود"}]'::jsonb)$$, 'FORBIDDEN', 'a cashier cannot create a product through the function');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(public.has_permission('catalog.manage') = true, 'a stock keeper carries catalog.manage: they buy the stock and type its cost');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.has_permission('catalog.manage') = true, 'an admin carries catalog.manage');
select t.ok((public.create_model_with_variants('TEST-97-A','منتج ٩٧',12000,null,null,'[{"size":"L","colorName":"أسود"}]'::jsonb)) is not null, 'an admin creates a product through the function');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.has_permission('catalog.manage') = true, 'the super admin carries catalog.manage');
select t.logout();

-- A company role of its own that carries the permission, the way the shop's picture keeper is set up.
insert into public.roles(id, company_id, key, name_ar) values
  ('00000000-0000-4000-8000-00000000097c', '10000000-0000-4000-8000-000000000001', 'social97', 'مسؤول الصور ٩٧');
insert into public.role_permission_sets(role_id, permission, allowed) values
  ('00000000-0000-4000-8000-00000000097c', 'catalog.manage', true);
insert into auth.users(id, email) values ('aaaaaaaa-0000-4000-8000-00000000097d', 'social97@test.local');
insert into public.profiles(id, company_id, full_name, role, custom_role_id) values
  ('aaaaaaaa-0000-4000-8000-00000000097d', '10000000-0000-4000-8000-000000000001', 'Social 97', 'cashier', '00000000-0000-4000-8000-00000000097c');

select t.login('aaaaaaaa-0000-4000-8000-00000000097d');
select t.ok(public.has_permission('catalog.manage') = true, 'a company role carrying catalog.manage answers true even on a cashier profile');
select t.ok(public.has_permission('settings.manage') = false, 'and only for what it was granted');
select t.logout();

-- The nine locks are on the three tables, and they are restrictive: they can only narrow, never widen.
select t.ok((
  select count(*) from pg_policies
   where schemaname = 'public' and permissive = 'RESTRICTIVE'
     and policyname in (
       'models_write_needs_catalog_manage','models_update_needs_catalog_manage','models_delete_needs_catalog_manage',
       'variants_write_needs_catalog_manage','variants_update_needs_catalog_manage','variants_delete_needs_catalog_manage',
       'variant_costs_write_needs_the_office','variant_costs_update_needs_the_office','variant_costs_delete_needs_the_office')
) = 9, 'the nine restrictive policies are in place');
