# Migrations

One number, one change. The ledger (`supabase_migrations.schema_migrations`) records a file by its full name, and the
files are applied in filename order — so the number decides the order, and nothing else does.

## The rule, from 0307 on

- **A new migration takes a number nobody has used.** Check with `ls supabase/migrations | cut -c1-4 | sort | uniq -d`
  before you pick one; if the number appears twice, take the next free one instead of adding a suffix.
- **A number that is already applied is never reused for a different change.** The database has already run whatever
  carries that name; a second file under the same number is a change that only some environments will see.
- **A re-created function carries PostgreSQL's default access again** — `EXECUTE` to `PUBLIC`, which includes `anon`.
  Any migration that re-creates a function must repeat its `grant`/`revoke`, and must add those statements to
  `apps/server-agent/src/restore-acl.ts` (the test beside it fails until it does).

## The four shared numbers that already exist

These were written before the rule and are applied in filename order. They are annotated in place rather than
renumbered: renumbering an applied migration desynchronises the ledger for every environment that already ran it.

| Number | Files, in the order they are applied |
| --- | --- |
| 0046 | `0046_fast_inventory_balances.sql`, then `0046a_app_role_values.sql` |
| 0060 | `0060_branch_reads_other_branch_balances.sql`, then `0060_order_holds_until_confirmed_or_cancelled.sql` |
| 0061 | `0061_set_variant_price.sql`, then `0061_size_prices.sql` |
| 0170 | `0170_branches_view_permission.sql`, then `0170_permission_scope_comes_from_the_account.sql` |
