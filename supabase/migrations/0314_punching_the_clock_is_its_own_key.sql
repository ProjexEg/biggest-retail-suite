-- 0314 - punching the clock is a permission of its own.
--
-- The till's attendance route checked that somebody was signed in and nothing else: any account on the device could
-- clock anybody in or out, and the office had no key to withhold. `attendance.clock` is now a key in the matrix, held
-- by the roles that work a shift. The route asks it with the same rule as a sale: a matrix that arrived without the key
-- refuses, and a matrix that never arrived keeps the till working.

insert into public.role_permissions (company_id, role, permission, allowed)
select r.company_id, r.role, 'attendance.clock', true
  from public.role_permissions r
 where r.permission = 'sales.create' and r.allowed
on conflict (company_id, role, permission) do nothing;
