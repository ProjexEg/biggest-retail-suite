-- 79: the seeder does not put the two removed switches back on the screen.
--
-- 0125 removed attendance.auto_payroll_deduction (it toggles payroll this system does not have) and 0129 removed
-- store.reservation_minutes (the real control is inventory_policy.hold_mode). seed_company_governance kept writing both,
-- so every company created afterwards — or any re-run of the demo seed — got two switches that change nothing.
-- 0271 takes them out of the seeder. This file seeds a brand-new company and asks what it got.

select t.logout();

insert into public.companies(id, name) values ('ccdd0000-0000-4000-8000-000000000301', 'شركة ٧٩');
select public.seed_company_governance('ccdd0000-0000-4000-8000-000000000301');

select t.ok(
  (select count(*) from public.setting_definitions
    where company_id = 'ccdd0000-0000-4000-8000-000000000301'
      and key in ('attendance.auto_payroll_deduction', 'store.reservation_minutes')) = 0,
  'a newly seeded company gets neither of the two removed switches');

select t.ok(
  (select count(*) from public.setting_definitions
    where company_id = 'ccdd0000-0000-4000-8000-000000000301'
      and key in ('attendance.accumulation','attendance.warning_threshold','attendance.report_threshold',
                  'pos.max_discount_percent','pos.offline_max_quantity','returns.window_days','returns.max_reprints',
                  'stock.low_threshold','customers.cashier_sees_full_phone')) = 9,
  'and still gets the other nine definitions the till and the console read');

-- Seeding twice is what a demo rebuild does; it must not bring them back either.
select public.seed_company_governance('ccdd0000-0000-4000-8000-000000000301');
select t.ok(
  (select count(*) from public.setting_definitions
    where company_id = 'ccdd0000-0000-4000-8000-000000000301'
      and key in ('attendance.auto_payroll_deduction', 'store.reservation_minutes')) = 0,
  'seeding the same company again does not bring them back');
