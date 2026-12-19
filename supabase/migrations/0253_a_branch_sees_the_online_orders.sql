-- 0253: the online queue is not a branch's queue.
--
-- The live company gives role 'branch' orders.manage and this tree does not. 0215 says why the tree is right: the
-- online orders are the online manager's queue, not a branch counter, and the company has a separate account for
-- them. This migration makes the tree's answer explicit and safe to apply in either order: the key is written as
-- false for a branch, whether it was there or not.
--
-- A branch keeps the ten keys it had plus the four attendance keys 0252 grants - fourteen in all, which is what the
-- live company is being brought to.
--
-- Safe to run more than once.

begin;

insert into public.role_permissions (company_id, role, permission, allowed)
select c.id, 'branch'::public.app_role, 'orders.manage', false
  from public.companies c
on conflict (company_id, role, permission) do update set allowed = false;

commit;
