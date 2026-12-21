-- 106: a role whose scope is a branch is refused when it has no branch, and a role that is branchless on purpose is not.
--
-- 0298: admin_overview_stats pins a non-admin to its own branch; a branch profile with no branch_id left `b` null, and
-- null means "the whole company" in every filter of the function.
select t.logout();

insert into auth.users(id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000106', 'branchless106@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000107', 'online106@test.local');
insert into public.profiles(id, company_id, branch_id, full_name, role) values
  ('aaaaaaaa-0000-4000-8000-000000000106', '10000000-0000-4000-8000-000000000001', null, 'Branch 106', 'branch'),
  ('aaaaaaaa-0000-4000-8000-000000000107', '10000000-0000-4000-8000-000000000001', null, 'Online 106', 'online_manager');

select t.login('aaaaaaaa-0000-4000-8000-000000000106');
select t.fails($$select public.admin_overview_stats(current_date, current_date)$$, 'FORBIDDEN',
              'a branch account with no branch is refused instead of reading the company');
select t.logout();

select t.login('aaaaaaaa-0000-4000-8000-000000000107');
select t.ok((public.admin_overview_stats(current_date, current_date)->>'sales') is not null,
            'an online manager carries no branch on purpose and still gets its overview');
select t.logout();

-- A branch account that does have one is answered, as 0297 left it.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((public.admin_overview_stats(current_date, current_date)->>'expenses_minor') is not null,
            'a branch account with a branch is still answered');
select t.logout();
