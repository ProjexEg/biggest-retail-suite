-- 103: the expense report answers a branch account its own branch, and nobody else's.
--
-- 0295: reports.view is granted to 'branch' by default, so a branch account opens the reports screen and calls this
-- function - which named 'branch_manager', a role nobody holds, and refused it. Widening the list alone would have
-- answered an empty list (the function was security invoker and the expenses policy answers only the money roles), so
-- the function is definer now and scopes the branch itself.
select t.logout();

insert into public.expenses(company_id, branch_id, category, amount_minor, created_at, voided_at) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-103-BRANCH1', 50000, now(), null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'TEST-103-VOIDED', 70000, now(), now()),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'TEST-103-BRANCH2', 90000, now(), null);

-- A branch account of the first branch: the expense report is the office's screen (Ahmed, 15 December), so the
-- branch is refused outright - it does not get its own branch's figures either, and asking for one by id changes
-- nothing because the call never reaches the rows.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select * from public.admin_expense_report(current_date, current_date)$$, 'FORBIDDEN', 'a branch account does not get the expense report');
select t.fails($$select * from public.admin_expense_report(current_date, current_date, '20000000-0000-4000-8000-000000000002')$$, 'FORBIDDEN', 'asking for a branch by id does not open it');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) from public.expenses) = 0, 'a branch account still reads no expense row directly');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.admin_expense_report(current_date, current_date) r where r.category like 'TEST-103-%') = 2,
            'an admin gets both branches and not the voided one');
select t.logout();
