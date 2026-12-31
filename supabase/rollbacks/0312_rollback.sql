-- Rollback for 0312: the storefront worker's own key keeps the door; anon and authenticated get it back.
-- Only if something outside the worker really needs it: that is the exposure this file closed.

grant execute on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) to anon, authenticated;
