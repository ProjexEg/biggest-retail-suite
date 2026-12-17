-- 0144: the stored role value for a branch account.
--
-- One account per branch, no manager of anything. Postgres will not let a new enum value be used in the same
-- transaction that adds it, so this file only adds it; 0145 moves the rows and the code onto it.

alter type public.app_role add value if not exists 'branch';
