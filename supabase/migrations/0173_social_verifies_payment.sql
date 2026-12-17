-- The social account runs the online order from confirmation to the hand-off, so it verifies the payment itself.
-- Admins and the accountant keep it; nothing else changes in the matrix.
insert into public.role_permissions(company_id, role, permission, allowed)
select c.id, 'online_manager'::public.app_role, 'orders.verify_payment', true
  from public.companies c
on conflict (company_id, role, permission) do update set allowed = true;
