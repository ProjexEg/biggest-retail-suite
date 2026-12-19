-- 0256: the shift guard sees the row it is guarding, whoever fires it.
--
-- 0255's trigger function ran with the caller's own rights, so its SELECT over public.cash_shifts was filtered by
-- company_isolation_shifts. A caller whose visibility is narrower than the branch being written - a branch account
-- writing for another branch, a session whose profile carries no branch - could then find no row, fall through the
-- guard, and reach the unique index: the raw «duplicate key value violates unique constraint» sentence the guard
-- exists to replace.
--
-- The check now runs as the function's owner (the table's owner bypasses its own RLS unless the table is forced),
-- with the search path pinned the way every other function in this schema pins it. Same rule, same message, one
-- guarantee instead of one that depends on who is calling.
--
-- Safe to run more than once.

alter function public.cash_shift_one_a_day_guard() security definer;
alter function public.cash_shift_one_a_day_guard() set search_path = public, pg_temp;

comment on function public.cash_shift_one_a_day_guard() is
  'One shift per branch per day (0147). Raises SHIFT_ALREADY_OPEN by name; runs as its owner so the check never depends on the caller''s row visibility.';
