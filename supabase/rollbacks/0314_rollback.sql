-- Rollback for 0314: the key leaves the matrix; the till's attendance route then finds it missing and refuses.
-- Only if the office decides punching is not a permission at all.

delete from public.role_permissions where permission = 'attendance.clock';
