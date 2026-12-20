-- 87: a company created by the seeder gets the eleven storefront keys, and an existing level is not overwritten.
--
-- 0023 wrote the storefront keys and a seeder for them, but nothing but the demo seed ever called that seeder, so a
-- company created through seed_company_governance came out without them. can_edit_storefront_setting_for then fell
-- back to 'grant_required' and refused an admin every storefront setting. 0279 makes the seeder call the storefront
-- one and backfills the companies that were created before it. This proves the rows, their levels, the admin's
-- access, and that a level already set on a company is left alone.

select t.logout();

-- A company created the way the product creates one.
insert into public.companies(id, name, currency) values ('ccdd0000-0000-4000-8000-000000000870', 'شركة ٨٧', 'EGP');
insert into auth.users(id, email) values ('aaaaaaaa-0000-4000-8000-000000000870', 'admin87@test.local');
select public.seed_company_governance('ccdd0000-0000-4000-8000-000000000870');
insert into public.profiles(id, company_id, branch_id, full_name, role)
values ('aaaaaaaa-0000-4000-8000-000000000870', 'ccdd0000-0000-4000-8000-000000000870', null, 'مدير ٨٧', 'admin');

select t.ok(
  (select count(*) from public.sensitive_actions
    where company_id = 'ccdd0000-0000-4000-8000-000000000870' and action_key like 'storefront.%') = 11,
  'the new company has all eleven storefront keys');

select t.ok(
  (select count(*) from public.sensitive_actions
    where company_id = 'ccdd0000-0000-4000-8000-000000000870'
      and action_key like 'storefront.%' and level = 'free') = 10,
  'ten of them are free');

select t.ok(
  (select level from public.sensitive_actions
    where company_id = 'ccdd0000-0000-4000-8000-000000000870' and action_key = 'storefront.policies') = 'grant_required',
  'the policies stay behind a grant');

-- The admin who holds storefront.manage can edit the free settings and cannot touch the policies.
select t.login('aaaaaaaa-0000-4000-8000-000000000870');
select t.ok(public.has_permission('storefront.manage'), 'the new company''s admin holds storefront.manage');
select t.ok(public.can_edit_storefront_setting('ccdd0000-0000-4000-8000-000000000870', 'brand'), 'brand is editable');
select t.ok(public.can_edit_storefront_setting('ccdd0000-0000-4000-8000-000000000870', 'homepage'), 'homepage is editable');
select t.ok(public.can_edit_storefront_setting('ccdd0000-0000-4000-8000-000000000870', 'catalog'), 'catalog is editable');
select t.ok(public.can_edit_storefront_setting('ccdd0000-0000-4000-8000-000000000870', 'theme'), 'theme is editable');
select t.ok(not public.can_edit_storefront_setting('ccdd0000-0000-4000-8000-000000000870', 'policies'), 'policies need a grant');
select t.logout();

-- A level the company already decided is not reset by a re-run of the seeder (0277 keeps homepage at super_admin here).
update public.sensitive_actions set level = 'super_admin'
 where company_id = 'ccdd0000-0000-4000-8000-000000000870' and action_key = 'storefront.homepage';
select public.seed_company_governance('ccdd0000-0000-4000-8000-000000000870');
select t.ok(
  (select level from public.sensitive_actions
    where company_id = 'ccdd0000-0000-4000-8000-000000000870' and action_key = 'storefront.homepage') = 'super_admin',
  'a level already set survives a second run of the seeder');

-- And the rows the file added to a company that predates it are the same eleven.
select t.ok(
  (select count(*) from public.sensitive_actions
    where company_id = '10000000-0000-4000-8000-000000000001' and action_key like 'storefront.%') = 11,
  'the company that existed before this file has the eleven keys too');

select t.logout();
