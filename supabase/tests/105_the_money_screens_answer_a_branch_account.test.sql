-- 105: the money screens answer a branch account its own branch, and every other role its own question.
--
-- 0297: admin_overview_stats and admin_cashbox_balances were security invoker, and the policies on expenses, cashboxes
-- and cashbox_movements answer only the money roles - so a branch account read zero expenses on the reports overview
-- while the expenses tab beside it read the real figure. Both run as their owner now and pin a branch account to its
-- own branch; a direct read of the money tables stays closed to it.
select t.logout();

insert into public.expenses(company_id, branch_id, category, amount_minor, created_at, voided_at) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-105-B1', 50000, now(), null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-105-VOID', 70000, now(), now()),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'TEST-105-B2', 90000, now(), null);
insert into public.cashboxes(company_id, branch_id, name) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-105-BOX-1'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'TEST-105-BOX-2');

-- A branch account: its own branch's expenses, not zero, and not another branch's.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((public.admin_overview_stats(current_date, current_date)->>'expenses_minor')::bigint = 50000,
            'a branch account''s overview counts its own branch''s expense, not zero');
select t.ok((public.admin_overview_stats(current_date, current_date)->>'expenses_minor')::bigint <> 160000,
            'and not the whole company''s');
select t.ok((select count(*) from public.admin_cashbox_balances() cb where cb.cashbox_name like 'TEST-105-BOX-%') = 1,
            'the cashbox screen answers a branch account only its own branch''s box');
select t.ok((select count(*) from public.expenses) = 0, 'a direct read of expenses is still closed to a branch account');
select t.logout();

-- A cashier of the first branch: the overview still answers its branch, the cashbox screen still refuses it.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((public.admin_overview_stats(current_date, current_date)->>'expenses_minor')::bigint = 50000,
            'a cashier''s overview counts its branch''s expense');
select t.fails($$select * from public.admin_cashbox_balances()$$, 'FORBIDDEN', 'a cashier still does not read cashbox balances');
select t.logout();

-- An admin and the super admin: the whole company.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
-- The expected figure is read from the table the same rule reads, not written as a number: the point of the assertion
-- is that the voided expense is out of it, and a hard number stops proving that the day another file adds an expense.
select t.ok((public.admin_overview_stats(current_date, current_date)->>'expenses_minor')::bigint
            = (select coalesce(sum(amount_minor), 0) from public.expenses where company_id = '10000000-0000-4000-8000-000000000001' and voided_at is null),
            'an admin''s overview counts both branches and leaves the voided one out');
select t.ok((select count(*) from public.admin_cashbox_balances() cb where cb.cashbox_name like 'TEST-105-BOX-%') = 2,
            'an admin reads both boxes');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok((public.admin_overview_stats(current_date, current_date)->>'expenses_minor')::bigint
            = (select coalesce(sum(amount_minor), 0) from public.expenses where company_id = '10000000-0000-4000-8000-000000000001' and voided_at is null),
            'the super admin reads the same company figure');
select t.logout();
