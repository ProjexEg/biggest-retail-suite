-- 0312 - a customer cannot ring the shop's order function themselves.
--
-- create_store_order was executable by anon and authenticated. The only caller is the storefront's worker, which holds
-- the service key; anyone else could call the function straight from a browser with the publishable key and skip the
-- rate limit, the price check the endpoint performs and the request log. The door is now the worker's alone.
--
-- apps/server-agent/src/restore-acl.ts replays this file's statements after a restore, and its test asserts that every
-- anon grant in the schema is one the storefront needs - create_store_order is no longer one of them.

revoke all on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) to service_role;
