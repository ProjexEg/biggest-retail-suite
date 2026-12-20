-- 86: the online manager can re-reserve, and a role without orders.manage still cannot.
--
-- 0067 replaced 0032's `has_permission('orders.manage')` guard with a role list, so an online manager - who holds the
-- permission and sees the button - was refused with FORBIDDEN. 0278 puts the permission back and keeps 0273's
-- twenties. This proves all three: the manager passes, the line is still held in twenties, and a role without the
-- permission is refused.

select t.logout();
-- The manager, and a lapsed hold on a line of 25.
-- 85 finishes by having the super admin deactivate this same account, and it is right to: that file proves the guard.
-- This file needs the account able to sign in, so it puts the role and the active flag back itself instead of
-- depending on what the file before it happened to leave behind.
update public.profiles set role = 'online_manager', branch_id = null, active = true where id = 'aaaaaaaa-0000-4000-8000-000000000007';
insert into public.locations(id, company_id, branch_id, name, kind, active)
values ('90000000-0000-4000-8000-000000000086','10000000-0000-4000-8000-000000000001',null,'مخزون أونلاين 86','online',true);
insert into public.models(id, company_id, code, name, base_price_minor, active)
values ('91000000-0000-4000-8000-000000000086','10000000-0000-4000-8000-000000000001','M-0086','موديل 86',10000,true);
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name, active)
values ('92000000-0000-4000-8000-000000000086','91000000-0000-4000-8000-000000000086','SKU-0086',1,'3XL','BLK','أسود',true);
insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta, reference_type, reason)
values ('10000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000086','92000000-0000-4000-8000-000000000086','opening',100,'test','fixture 86');
insert into public.online_orders(id, company_id, order_no, status, subtotal_minor, total_minor, idempotency_key)
values ('93000000-0000-4000-8000-000000000086','10000000-0000-4000-8000-000000000001','WEB-TEST-0086','pending',250000,250000,'test-0086-idempotency-key');
insert into public.online_order_lines(order_id, variant_id, quantity, unit_price_minor)
values ('93000000-0000-4000-8000-000000000086','92000000-0000-4000-8000-000000000086',25,10000);
insert into public.stock_reservations(company_id, order_id, location_id, variant_id, quantity, status, expires_at)
values ('10000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000086',
        '90000000-0000-4000-8000-000000000086','92000000-0000-4000-8000-000000000086',25,'active',now() - interval '1 hour');

select t.login('aaaaaaaa-0000-4000-8000-000000000007');
select t.ok(public.current_app_role()::text = 'online_manager', 'the caller is the online manager');
select t.ok(public.has_permission('orders.manage'), 'the online manager holds orders.manage');

select t.ok(
  public.re_reserve_online_order('93000000-0000-4000-8000-000000000086') = 1,
  'the online manager re-reserves the order');

select t.ok(
  (select coalesce(sum(quantity),0) from public.stock_reservations
    where order_id = '93000000-0000-4000-8000-000000000086' and status = 'active' and expires_at > now()) = 25,
  'the line is still held in twenties: 20 + 5');

-- A role that does not hold orders.manage is still refused: the guard is the permission, not "anyone".
select t.logout();
update public.profiles set role = 'stock_keeper', branch_id = '20000000-0000-4000-8000-000000000001'
 where id = 'aaaaaaaa-0000-4000-8000-000000000005';
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(not public.has_permission('orders.manage'), 'the stock keeper does not hold orders.manage');
select t.fails(
  $q$select public.re_reserve_online_order('93000000-0000-4000-8000-000000000086')$q$,
  'FORBIDDEN',
  'a role without orders.manage is refused');

select t.logout();
