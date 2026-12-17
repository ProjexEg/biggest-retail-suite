-- 0186: a fresh build keeps two function overloads that production no longer has.
--
-- Both were replaced by wider signatures (the eight-argument console_post_supplier_return, and the eleven-argument
-- create_store_order that takes p_expected_prices). CREATE OR REPLACE with a new argument list adds an overload
-- instead of replacing the old one, so a database built from this migration set also carries the stale five- and
-- ten-argument versions, and a call that leaves the newer arguments out resolves to them. Production was cleaned by
-- hand; this makes the set do it, so a fresh build and production end up as the same schema.
drop function if exists public.console_post_supplier_return(uuid, uuid, integer, text, text);
drop function if exists public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text);
