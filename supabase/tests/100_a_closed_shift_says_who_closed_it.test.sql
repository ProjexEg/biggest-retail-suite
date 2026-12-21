-- 100: a closed shift says who closed it.
--
-- 0292: close_cash_shift lets a super admin, an admin or a branch role close someone else's drawer, and the row kept
-- only the opener's name - while the forced close wrote an audit row and the ordinary close wrote nothing. The normal
-- close now records closed_by and leaves the same trail.
select t.logout();

-- 0292: a cashier of this file's own opens a shift, and the admin closes it.
insert into auth.users(id, email) values ('aaaaaaaa-0000-4000-8000-00000000098a', 'cashier98@test.local');
insert into public.profiles(id, company_id, branch_id, full_name, role) values
  ('aaaaaaaa-0000-4000-8000-00000000098a', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Cashier 98', 'branch');
insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
values ('00000000-0000-4000-8000-00000000098b', '20000000-0000-4000-8000-000000000001', 'TEST-98', 'aaaaaaaa-0000-4000-8000-00000000098a', now() - interval '2 hours', 0);

select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(public.close_cash_shift('00000000-0000-4000-8000-00000000098b', 0) = 0, 'the admin closes the cashier''s shift');
select t.logout();

select t.ok((select closed_by from public.cash_shifts where id = '00000000-0000-4000-8000-00000000098b')
            = 'aaaaaaaa-0000-4000-8000-000000000002', 'the shift records the admin who closed it, not only the cashier who opened it');
select t.ok((select count(*) from public.audit_logs
              where action = 'cash_shift.closed' and entity = 'cash_shift' and entity_id = '00000000-0000-4000-8000-00000000098b') = 1,
            'the ordinary close writes the audit row the forced close already wrote');

