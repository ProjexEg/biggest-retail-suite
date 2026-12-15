-- 0068 — the sync ingest and the stock reservation helper must not be callable from a browser.
--
-- Both are SECURITY DEFINER and take the company / branch / order / variant they act on as
-- parameters, so a caller holding only the publishable key could write into outbox or hold stock
-- for a company it has nothing to do with. Neither is called from the store or the admin:
-- the storefront creates orders through the API worker with the service key, the worker calls
-- ingest_outbox_batch itself, and the branch agent calls refuse_stock_transfer as a signed-in user.

revoke execute on function public.ingest_outbox_batch(jsonb) from public, anon, authenticated;
grant  execute on function public.ingest_outbox_batch(jsonb) to service_role;

revoke execute on function public.reserve_online_stock(uuid, uuid, uuid, uuid, integer, integer) from public, anon, authenticated;
grant  execute on function public.reserve_online_stock(uuid, uuid, uuid, uuid, integer, integer) to service_role;

revoke execute on function public.refuse_stock_transfer(uuid, text) from public, anon;
grant  execute on function public.refuse_stock_transfer(uuid, text) to authenticated, service_role;

-- New tables in this schema hand the browser role TRUNCATE, REFERENCES and TRIGGER by default.
-- PostgREST cannot use them, and a browser role has no business holding them.
revoke truncate, references, trigger on all tables in schema public from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon;
