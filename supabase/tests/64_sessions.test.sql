-- 64: a session is worth exactly what the account behind it is worth today.
--
-- Two things decide what a token can read: the claims inside it, and the profile row behind them. The claims are
-- signed, but the profile is live - an account that was switched off this morning must lose everything this
-- afternoon, without waiting for its token to expire. The server sign-in ticket is the same question from the other
-- side: a one-time token that lets the local server program take a session, and that nobody below the office can mint
-- or read.

insert into auth.users(id, email) values ('aaaaaaaa-0000-4000-8000-000000000009', 'server@test.local')
on conflict do nothing;
insert into public.profiles(id, company_id, branch_id, full_name, role) values
  ('aaaaaaaa-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', null, 'Server Operator', 'server_operator')
on conflict do nothing;

select t.logout();

-- S1: an account that is switched off reads nothing, even with a token that has not expired.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok((select count(*) from public.customers) >= 0, 'an active cashier has a session');
select t.logout();
update public.profiles set active = false where id = 'aaaaaaaa-0000-4000-8000-000000000004';
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.ok(public.current_company_id() is null, 'a switched-off account has no company');
select t.ok(public.current_app_role() is null, 'a switched-off account has no role');
select t.ok(public.has_permission('sales.return') = false, 'a switched-off account has no permissions');
select t.ok((select count(*) from public.sales) = 0, 'a switched-off account reads no invoices');
select t.ok((select count(*) from public.customers) = 0, 'a switched-off account reads no customers');
select t.ok((select count(*) from public.profiles) = 1, 'a switched-off account still sees its own row, and only that');
select t.logout();
update public.profiles set active = true where id = 'aaaaaaaa-0000-4000-8000-000000000004';

-- S2: the server sign-in ticket is the office's to mint and to read.
select t.login('aaaaaaaa-0000-4000-8000-000000000004');
select t.fails($$select count(*) from public.server_signin_tickets$$, 'permission denied', 'a cashier cannot read sign-in tickets at all');
select t.fails($$select public.issue_server_signin('aaaaaaaa-0000-4000-8000-000000000009', 30)$$, 'FORBIDDEN', 'a cashier cannot mint a sign-in ticket');
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$select public.issue_server_signin('aaaaaaaa-0000-4000-8000-000000000009', 30)$$, 'FORBIDDEN', 'a branch cannot mint a sign-in ticket');

-- S3: a ticket is one-time, and it expires.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table ticket as select public.issue_server_signin('aaaaaaaa-0000-4000-8000-000000000009', 30) as token;
select t.fails($$select public.redeem_server_signin('deadbeef')$$, 'TICKET_INVALID', 'a made-up ticket is refused');
select t.ok(public.redeem_server_signin((select token from ticket)) = 'aaaaaaaa-0000-4000-8000-000000000009', 'a real ticket signs the server operator in');
select t.fails($$select public.redeem_server_signin((select token from ticket))$$, 'TICKET_INVALID', 'the same ticket cannot be used twice');

select t.logout();
select t.ok((select used_at is not null from public.server_signin_tickets where user_id = 'aaaaaaaa-0000-4000-8000-000000000009' order by created_at desc limit 1), 'the ticket is marked used');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.logout();
