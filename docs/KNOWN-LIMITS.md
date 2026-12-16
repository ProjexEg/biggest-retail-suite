# Known limits, and what has not been proved

This page exists so nobody has to guess which parts of this system have been seen working and which have only been read.
If something is not on the "proved" side, treat it as unproven until somebody runs it.

## Three things that cannot be proved from this repository alone

1. **The till's own screens.** `apps/branch-agent` is the shop server: it holds the local SQLite database, posts sales to
   the cloud and mirrors data down. The cashier's point-of-sale interface that a person taps is not in this repository,
   so nothing about how it looks or behaves can be verified here — only what it sends and what the cloud does with it.
2. **A Cloudflare Worker deployment.** `wrangler deploy` needs a Cloudflare credential that is not available to the
   agent working in this repository. The bundle is checked with `wrangler deploy --dry-run` (which passes and reports the
   bindings), but a real deploy has to be run by someone holding the credential, or by the Workers Builds connection.
3. **The Windows programs.** `apps/branch-agent` and `apps/server-agent` are packaged for Windows; the Electron shell,
   the installer and the local service have not been run here.

## Deploy limits that shape the work

- **Vercel:** 100 deployments per day on the free plan, and the quota is shared by both projects. When it is spent, no
  deploy goes out until it resets; a change that is committed but not deployed is normal here, and must be said out loud
  rather than assumed live.
- **Workers Builds:** the API deploys on push to `main`. Its watch paths are `apps/api/**`, `packages/**` and
  `pnpm-lock.yaml`. There is no `package-lock.json` in this repository (it uses pnpm with a single root lockfile), so a
  build step written as `npm ci` fails before wrangler is reached — use pnpm, or `npm install` at `apps/api`.
- **Supabase:** migrations are applied deliberately, one number at a time; there is no auto-apply from the repository.

## Building the chain from an empty database

The only check that catches a migration that redefines a function without carrying the previous version's guards is a
build from an empty database, applying every file in `supabase/migrations` in order. Two things will stop it on a
machine that is not Supabase itself:

- **The `security_invoker` view option needs PostgreSQL 15 or later.** On 14 the build stops at
  `0009_branch_sync_and_inventory.sql` with `unrecognized parameter "security_invoker"`. Build on 15+, or strip the
  clause while building and accept that the run then proves the order of the chain and the shape of the functions, not
  the view options.
- **The `auth` schema belongs to the platform, not to this repository.** The chain calls `auth.uid()`, `auth.role()` and
  `auth.jwt()`, and it needs the `anon`, `authenticated` and `service_role` roles. A bare database needs those created
  first, or the build stops at `0001_core.sql` with `schema "auth" does not exist`.

Run with `ON_ERROR_STOP=1` so the first failure stops the run and names its file. A run that reaches the last migration
with no stop, and then finds the expected functions in the result, is the proof; a run that "mostly worked" is not.

## Unproven or assumed, as of the last session

- `pos.max_discount_percent` and `customers.cashier_sees_full_phone` are carried to the till by the change feed added
  in 0130, and the counter is where they are enforced. The feed has been seen emitting a settings row; a till acting on
  the value has not been seen, because the cashier's own interface is not in this repository.
- `store.reservation_minutes` was removed in 0129: it was a second switch for the hold that
  `inventory_policy.hold_mode` already owns, and two switches for one rule is how a screen starts lying.
- A cash refund with no shift open is refused on the till, with its own sentence, and that refusal has been run. The
  cloud does not do the same: `post_sale_return` moves the cashbox and never asks whether a shift is open, and the
  console has no path that posts a refund or a cash correction against a closed shift (it can review one and force-close
  one, nothing else). So a refund posted through the API or the cloud return path is recorded without an open shift.
- The till's return path does not call `post_sale_return`; it writes its own local return and mirrors it. The till
  refuses a return on a voided invoice in its own words, but whether it enforces the return window, the refund cap and
  the document-number idempotency the same way has not been checked.
- Online orders now carry a branch-shaped home (`branches.kind = 'online'`, one per company, 0133) and `sales_unified`
  says which one, so the per-branch report shows the channel instead of dropping it. No account has been moved onto
  that branch: which profile sees it is a decision nobody has made yet, so the online manager's own dashboard can
  still read zero until it is.
- The store's stock source (branches, warehouse, or a separate online stock) is not built; `safety_stock` is not
  replaced by it yet.
- A held return ages out after `returns.held_link_days` (default 30) and is marked expired with an audit row naming the
  invoice number, counted on the dashboard. Expiry deliberately leaves stock and money alone: the goods are on the
  shelf, and no cash was ever booked on the cloud for a held return. Nothing runs the expiry on a timer yet; it runs
  when `expire_held_returns()` is called, which today means a person or a scheduled job, and no schedule exists.
- `sales_unified` includes voided sales in its rows; consumers must filter `status = 'posted'`, and every consumer found
  so far does.

## Habits that keep this honest

- Never call something done because it rendered. Open it, use it, read the row back from the database.
- A screen that hides a button is not a permission; test the function with the role's own session.
- When a check contradicts an earlier report, say so in the same words the earlier report used, and correct it.
- Delete test rows by id, with their movements and audit rows, and verify the balance afterwards.
