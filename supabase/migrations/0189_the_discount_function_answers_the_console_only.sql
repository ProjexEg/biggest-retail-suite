-- 0189: the discount function answers the console, not everyone.
--
-- 0187 created set_model_discount with create or replace and no privileges of its own, so it kept Postgres's default:
-- EXECUTE to PUBLIC, which every role inherits, anon included. Every other function in this repo is revoked from
-- public and anon and granted to authenticated only, and the function already refuses a caller without the role and
-- the catalog permission. This brings the grant in line with the rest. The function's body does not change.

revoke all on function public.set_model_discount(uuid, numeric) from public, anon;
grant execute on function public.set_model_discount(uuid, numeric) to authenticated;
