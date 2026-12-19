-- Rollback for 0260: return_stock_transfer leaves. Transfers in transit go back to the limbo 0260 removed - out of
-- the sender's ledger and never in anyone else's - so roll this back only with that in mind.
--
-- A transfer already returned keeps its stock_movements row and its cancelled status: this removes the door, not the
-- history behind it.
--
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

drop function if exists public.return_stock_transfer(uuid, text);

-- The console calls the function by name; PostgREST has to be told it is gone, or the next call reaches a function
-- that no longer exists instead of a clean 404.
notify pgrst, 'reload schema';

commit;
