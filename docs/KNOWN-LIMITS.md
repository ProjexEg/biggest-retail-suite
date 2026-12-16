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

## Unproven or assumed, as of the last session

- The attendance `accumulation` setting (`monthly` / `cumulative`) is defined and not read.
- `returns.max_reprints`, `pos.max_discount_percent`, `customers.cashier_sees_full_phone` and
  `store.reservation_minutes` are defined and not read (see `SETTINGS-CATALOGUE.md`).
- The rule that a cash refund after a closed shift must be refused (the cashier opens a new shift) is agreed and **not
  yet written** into the cloud functions.
- The till's return path does not call `post_sale_return`; it writes its own local return and mirrors it. The till
  refuses a return on a voided invoice in its own words, but whether it enforces the return window, the refund cap and
  the document-number idempotency the same way has not been checked.
- Online orders are not yet their own branch. They carry no branch, and the sales policy therefore gives the online
  manager no sales rows at all.
- The store's stock source (branches, warehouse, or a separate online stock) is not built; `safety_stock` is not
  replaced by it yet.
- A return whose sale never arrives stays held forever; nothing ages it out or alerts on it.
- `sales_unified` includes voided sales in its rows; consumers must filter `status = 'posted'`, and every consumer found
  so far does.

## Habits that keep this honest

- Never call something done because it rendered. Open it, use it, read the row back from the database.
- A screen that hides a button is not a permission; test the function with the role's own session.
- When a check contradicts an earlier report, say so in the same words the earlier report used, and correct it.
- Delete test rows by id, with their movements and audit rows, and verify the balance afterwards.
