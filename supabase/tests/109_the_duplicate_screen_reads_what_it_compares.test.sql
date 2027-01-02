-- 109: the duplicate-customer screen answers the office, not "permission denied".
--
-- 0028 made find_duplicate_customers a plain SQL function over tables no signed-in role may read directly, so every
-- call failed. 0319 makes it definer behind the same permission merging uses. Two customers share a name and a phone's last four digits: the office
-- sees them as a duplicate pair, and a role without customers.merge is refused rather than shown the customers.
select t.logout();
insert into public.customers(id, company_id, name, phone_normalized, phone_last4) values
  ('00000000-0000-4000-8000-00000000109a', '10000000-0000-4000-8000-000000000001', 'عميل ١٠٩', '010900000011', '0011'),
  ('00000000-0000-4000-8000-00000000109b', '10000000-0000-4000-8000-000000000001', 'عميل ١٠٩', '010900000022', '0011');

select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok((select count(*) from public.find_duplicate_customers()) >= 2, 'the super admin sees the duplicate pair');
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok((select count(*) from public.find_duplicate_customers()) >= 2, 'an admin sees the duplicate pair too');
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.fails($$select * from public.find_duplicate_customers()$$, 'FORBIDDEN', 'a stock keeper is refused, not shown the customers');
select t.logout();
