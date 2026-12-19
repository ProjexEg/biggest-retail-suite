-- 0234: eta_receipts and service_usage_daily leave. Nothing in the code, the views or the functions reads either of them
-- (checked: no function body, no view definition, no foreign key), both were empty, and the audit listed them as the only
-- two tables with no reader at all. Their column definitions are kept in
-- supabase/rollbacks/pre0232-dropped-tables-definitions.json, and supabase/rollbacks/0234_rollback.sql recreates them
-- (this comment named both files when they had never been written; they exist now, built from 0002_operations.sql).
begin;
drop table if exists public.eta_receipts;
drop table if exists public.service_usage_daily;
commit;
