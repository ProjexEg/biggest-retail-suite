-- 0253: a branch holds orders.manage, so the two databases agree on the role.
--
-- The live company gives role 'branch' orders.manage and a database built from this tree does not; the tree gives it
-- catalog.view, customers.create and sales.create and the live company does not. The union of the two is what a
-- branch actually does: look at the products, add a customer, write an invoice, and see the online orders that come
-- to its shop. This adds the one key the tree is missing; the live side is brought up to the same union by hand.
--
-- What this changes for a branch: the «الطلبات الإلكترونية» screen appears, and transition_online_order accepts the
-- role it already named (0174 lists 'branch' in its role check). Whether a branch should see the online queue at all
-- is a question for the owner; until it is answered the tree and the live database say the same thing.
--
-- Safe to run more than once.

begin;

insert into public.role_permissions (company_id, role, permission, allowed)
select c.id, 'branch'::public.app_role, 'orders.manage', true
  from public.companies c
on conflict (company_id, role, permission) do update set allowed = true;

commit;
