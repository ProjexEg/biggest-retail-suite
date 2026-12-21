-- 0299: TRIED ON THE LIVE DATABASE AND REVERTED. THIS FILE MUST NOT BE APPLIED AGAIN.
--
-- It was written to index the date columns the reports range over - sales(company_id, occurred_at),
-- online_orders(company_id, created_at), expenses(company_id, created_at), returns(branch_id, created_at),
-- customers(company_id, created_at). The live database already carried equivalent indexes under other names, serving
-- twenty-two thousand queries, so applying this created five duplicates; they were dropped again the same day.
--
-- What went wrong is worth keeping: the repository is not the whole database. A migration written from the migrations
-- alone cannot tell an index that is missing from one that exists and was created outside the repository - read
-- pg_indexes on the database before adding an index, the way a function body is compared against the live definition.
--
-- The number is kept so the sequence has no gap, and the file is left with no statement in it so that a run of the
-- migrations on a fresh database does nothing. If the indexes are ever genuinely needed, they belong in a new
-- migration written after reading pg_indexes, with their real names.

do $$ begin
  -- Nothing to do. This file is a record, not a change.
  null;
end $$;
