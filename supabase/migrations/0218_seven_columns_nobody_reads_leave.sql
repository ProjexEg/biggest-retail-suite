-- 0218: seven columns nobody reads leave.
--
-- The database audit looked for columns that are written (or filled by their own default) and read by nothing - no code,
-- no function, no view, no policy, no trigger, no index worth keeping:
--
--   sales.server_created_at              filled on 1,293 rows, never read
--   stock_movements.server_created_at    filled on 6,314 rows, never read
--   attendance_events.server_received_at filled on 406 rows, never read
--   categories.parent_id                 no values at all; the catalogue is flat
--   collection_ratings.comment           no values at all
--   online_orders.internal_note          no values at all
--   product_sources.imported_at          its table is empty
--
-- Checked before writing this: no .ts/.tsx/.js/.sql file in the repo names any of them outside the table definitions in
-- 0001 and 0023, no view selects them, and the sync pull reads `change_log` payloads rather than the tables, so a till
-- keeps whatever its own rows already carry. The storefront bootstrap asks for models, variants, customers, quotas,
-- settings and cashboxes only - none of these tables.
--
-- Dropping a column drops its constraints and indexes with it; product_sources' index is dropped first so the intent is
-- written down rather than implied. Nothing here moves a row.

drop index if exists public.product_sources_company_idx;

alter table public.sales drop column if exists server_created_at;
alter table public.stock_movements drop column if exists server_created_at;
alter table public.attendance_events drop column if exists server_received_at;
alter table public.categories drop column if exists parent_id;
alter table public.collection_ratings drop column if exists comment;
alter table public.online_orders drop column if exists internal_note;
alter table public.product_sources drop column if exists imported_at;
