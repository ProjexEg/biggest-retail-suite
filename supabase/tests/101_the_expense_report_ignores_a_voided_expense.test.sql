-- 101: the expense report ignores a voided expense.
--
-- 0293: admin_overview_stats stopped counting a voided expense in 0208 and admin_expense_report did not, so the two
-- screens would show two expense totals for the same period the first time an expense was voided.
select t.logout();

-- 0293: two expenses today, one of them voided.
insert into public.expenses(company_id, branch_id, category, amount_minor, created_at, voided_at) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-98-KEPT', 123400, now(), null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-98-VOIDED', 999900, now(), now());

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select r.total_minor from public.admin_expense_report(current_date, current_date) r where r.category = 'TEST-98-KEPT') = 123400,
            'the expense report counts an expense that stands');
select t.ok(not exists (select 1 from public.admin_expense_report(current_date, current_date) r where r.category = 'TEST-98-VOIDED'),
            'the expense report ignores an expense that was voided');
select t.logout();

