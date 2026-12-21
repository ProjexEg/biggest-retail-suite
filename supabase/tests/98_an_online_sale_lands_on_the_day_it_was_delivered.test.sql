-- 98: an online sale lands on the day it was delivered.
--
-- 0290: sales_unified took a fulfilled online order's occurred_at from the day the order was placed, so a report for a
-- period counted the orders placed in it and not the ones delivered in it - and last week's figures changed after they
-- had been read, when an old order was delivered. The order's own trail records the moment it became fulfilled; that is
-- when the sale happened, and the order date stays as the fallback for an order that carries no such event.
select t.logout();

-- 0290: an order placed five days ago and fulfilled two days ago.
insert into public.online_orders(id, company_id, order_no, status, subtotal_minor, total_minor, idempotency_key, created_at)
values ('00000000-0000-4000-8000-00000000098f', '10000000-0000-4000-8000-000000000001', 'TEST-98-ORDER', 'fulfilled',
        5000, 5000, 'test-98-order-key', now() - interval '5 days');
insert into public.online_order_events(company_id, order_id, kind, to_value, created_at)
values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000098f', 'status', 'fulfilled', now() - interval '2 days');

-- An order that carries no fulfilment event still lands on the day it was placed.
insert into public.online_orders(id, company_id, order_no, status, subtotal_minor, total_minor, idempotency_key, created_at)
values ('00000000-0000-4000-8000-00000000098e', '10000000-0000-4000-8000-000000000001', 'TEST-98-ORDER-B', 'fulfilled',
        700, 700, 'test-98-order-key-b', now() - interval '9 days');

select t.ok((select u.occurred_at from public.sales_unified u where u.id = '00000000-0000-4000-8000-00000000098f')
            = (select min(e.created_at) from public.online_order_events e where e.order_id = '00000000-0000-4000-8000-00000000098f' and e.kind = 'status' and e.to_value = 'fulfilled'),
            'an online sale lands on the moment it was delivered');
select t.ok((select u.occurred_at::date from public.sales_unified u where u.id = '00000000-0000-4000-8000-00000000098f')
            = (now() - interval '2 days')::date, 'that is the delivery day, not the order day');
select t.ok((select u.occurred_at::date from public.sales_unified u where u.id = '00000000-0000-4000-8000-00000000098e')
            = (now() - interval '9 days')::date, 'an order with no fulfilment event keeps the day it was placed');
