-- 0234: eta_receipts and service_usage_daily leave. Nothing in the code, the views or the functions reads either of them
-- (checked: no function body, no view definition, no foreign key), both were empty, and the audit listed them as the only
-- two tables with no reader at all. Their column definitions are kept in pre0232-dropped-tables-definitions.json and
-- rollback-0234.sql recreates them.
begin;
drop table if exists public.eta_receipts;
drop table if exists public.service_usage_daily;
commit;
