-- Restore the SQL privileges required by authenticated Supabase clients.
-- IMPORTANT: This does NOT disable RLS. Row-level policies remain the data boundary.
-- The earlier migrations enabled RLS but did not grant table privileges to `authenticated`.

GRANT USAGE ON SCHEMA public TO authenticated;

-- Only expose SELECT on public tables that explicitly have RLS enabled.
-- Policies continue to decide which rows the current user may read.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT namespace.nspname AS schema_name, relation.relname AS table_name
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relkind IN ('r', 'p')
      AND relation.relrowsecurity = true
  LOOP
    EXECUTE format(
      'GRANT SELECT ON TABLE %I.%I TO authenticated',
      item.schema_name,
      item.table_name
    );
  END LOOP;
END
$$;

-- The Admin UI currently upserts customer records directly. Its existing
-- customers_company RLS policy constrains those writes to the user's company.
GRANT INSERT, UPDATE ON TABLE public.customers TO authenticated;

-- Ask PostgREST to refresh its schema/privilege cache.
NOTIFY pgrst, 'reload schema';
