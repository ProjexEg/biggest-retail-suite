# Migrations: numbering, ownership, and the rules that keep them safe

`supabase/migrations/` is the single definition of the database. Both the cloud copy and a shop server built from
scratch read this directory; there is no second schema anywhere else in the repository. 212 files as of 0211, and this
sentence is not the count: `ls supabase/migrations | wc -l` is, and the highest number in the directory is the one that
matters. Exactly one file per number, 0001 upward, no gaps and no duplicates.

## Numbering and who owns what

Two people write migrations here, and the numbers must never collide, because a database applies each number once.

| Range | Owner | Notes |
|---|---|---|
| 0001 – 0112 | shared history | written before the split |
| 0113 | cloud (console side) | the void: `sales.status`, `void_sale`, `sale.voided` dispatch |
| 0114 – 0116 | branch (shop server side) | branch agent's own three |
| 0117 | cloud | a return cannot be rung against a voided invoice |
| 0118 – 0119 | branch | event ordering, suppliers change log |
| 0120 – 0126 | cloud | unmatched returns (0120–0122), settings wiring (0123–0126) |

Rules:
- A new number is claimed with the other side before the file is written. If a number is taken, the later file is
  renumbered; content never changes in a renumber.
- A migration that changes behaviour on both sides (for example the dispatcher) belongs to whoever writes it, and the
  other side merges the file rather than re-implementing the function.
- Never edit an applied migration. Add a new one.

## What a migration in this repository must do

These are not style preferences; each one comes from a failure that already happened.

1. **One definition.** A table, a view or a function is defined once, in this directory. Do not create a second copy on
   one side of the system.
2. **Start from the live body.** A `create or replace function` written from an older file silently deletes fixes that
   were applied directly. Fetch the current definition first (`select pg_get_functiondef(oid) from pg_proc where
   proname = '...'`) and change only what the migration is about.
3. **Adding a parameter creates an overload.** A function with a new defaulted parameter does not replace the old one;
   both exist and calls become ambiguous. Drop the old signature explicitly in the same migration.
4. **Policies are additive.** `drop policy` then `create policy` in one file, so a failed half never leaves a table with
   no policy at all.
5. **Backfill is separate from the schema change** and is run only where it is deterministic and can be seen: on a
   database the author can inspect. The live database gets it only with the owner's word.

## Applying

- Cloud: the Supabase project for this system; migrations are applied in number order.
- Shop server: a fresh database is built by applying every file in order. That is the test that proves the set is
  complete — if a table is missing from the set, a fresh build has no such table.
- `pnpm db:push` (which passes `--remote` explicitly) pushes the linked remote project. Do not remove `--remote`; CLI v3
  defaults `db push` to the local stack.

## Conventions used by the functions in this schema

- Every operation function is `security definer` with `set search_path to 'public'`.
- Every operation function starts with a role or permission gate, before it reads the row it is about: otherwise a
  caller with no right to the operation can tell a real id from a fake one by which error comes back.
- Idempotency is a client key (`p_client_key`) or a natural key (branch + document number). A repeat answers with the
  row that already exists instead of writing a second one.
- Money is integer minor units. Stock is a ledger (`stock_movements`), never an editable quantity.
- Every write records an `audit_logs` row with the actor and the after-state.
