-- 0046a_app_role_values.sql
-- The production database's app_role carries two values that no migration in this repository adds:
-- server_operator (0047 uses it) and online_manager (0050 uses it). Both were added to the live
-- database directly, so a shop server rebuilt from these migrations ended up with a type that could
-- not hold a profile row carrying either one, and the first copy of profiles failed on it.
--
-- Additive and idempotent: on the cloud these are already present and this changes nothing.

alter type public.app_role add value if not exists 'server_operator';
alter type public.app_role add value if not exists 'online_manager';
