# Deployment Guide

## Supabase

1. Create a project and configure Auth redirect URLs.
2. After installing dependencies, run `pnpm exec supabase login` and `pnpm exec supabase link --project-ref YOUR_PROJECT_REF`.
3. Review the remote plan with `pnpm exec supabase db push --dry-run --remote`, then run `pnpm db:push` to sync and apply the migrations to the linked remote project. CLI v3 defaults `db push` to the local stack, so this repository passes `--remote` explicitly; do not remove it.
4. Configure RLS and test using non-owner users. Never ship service role to the browser.
5. Set API secrets in Cloudflare Worker secrets, not in source control.

## Cloudflare

Deploy the Worker with `pnpm --filter @suite/api deploy` (the Wrangler script is in the API package) and configure every variable in `apps/api/.dev.vars.example` as a Cloudflare secret/variable. The product-image R2 binding is named `PRODUCT_MEDIA` and the configured bucket is `biggest-product-media`; create it with `wrangler r2 bucket create biggest-product-media`. Attach a public custom domain to the bucket (for example `images.example.com`) and set `R2_PUBLIC_URL` to that domain. Also set `NEXT_PUBLIC_R2_PUBLIC_URL` in the Admin build environment to the same public base URL so the admin can render saved images. Do not expose private documents in this public image bucket. Deploy the two Next.js apps with a supported Next.js host/adapter; validate its current compatibility matrix before using an edge runtime.

## Product media

The Admin image uploader sends a Supabase-authenticated multipart request to `/v1/admin/models/:modelId/images`. It accepts JPG, PNG and WebP, up to 6 MB, and checks the file signature on the Worker. The Worker writes the image to R2 and stores only the object key in `model_images`. For local development, create the R2 bucket and set `R2_PUBLIC_URL` in `apps/api/.dev.vars`; set `NEXT_PUBLIC_R2_PUBLIC_URL` in `apps/admin/.env.local` before starting the Admin app. The public domain must serve the bucket objects without changing the stored key paths.

## Branch Windows package

Each physical till needs its own `BRANCH_ID`, `BRANCH_LOCATION_ID`, `BRANCH_DEVICE_ID`, `BRANCH_DEVICE_TOKEN`, `BRANCH_CASHIER_ID`, `BRANCH_ATTENDANCE_EMPLOYEE_ID` and a random `BRANCH_LOCAL_TOKEN` of at least 32 characters. The device token is registered in `sync_devices` as a SHA-256 hash of the exact token text; never store the plain device token in the database. Ensure its branch location and offline quotas exist before a first bootstrap. Build and sign the Electron app on Windows. Set data directory under `%ProgramData%`, configure automatic startup, Windows Firewall rules, device registration and daily backup to a second physical disk. Do not expose the loopback printer endpoint to the public network. LAN mode must use an explicit allowlist and device token.

## Local server

Run Server Agent under a dedicated least-privilege Windows service account. Configure `LOCAL_DATABASE_URL`, `PG_DUMP_PATH`, `SERVER_API_TOKEN` (32+ random characters) and `BACKUP_ENCRYPTION_KEY` (32+ random characters). Use a separate data disk and a separate backup disk; enable BitLocker. Verify restore monthly. Current Server Agent backups a configured local PostgreSQL instance; it is not yet a full automatic cloud-to-local replication engine.

## Supabase API keys

The browser apps use `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY`). The Worker uses `SUPABASE_SECRET_KEY` (`sb_secret_...`) and supports `SUPABASE_SERVICE_ROLE_KEY` only as a legacy fallback. The code uses the current stable Supabase JS v2 SDK line. Never pass the server secret to the browser.

## First super-admin user

The bootstrap migration creates the BIGGEST company, a generic main branch, warehouse/branch/online locations, the initial code template and default feature flags. The first Super Admin is provisioned manually without sending email: add the Auth user through Supabase Authentication → Users with Auto Confirm enabled, then run `docs/CREATE-FIRST-SUPER-ADMIN.sql` to create the matching `profiles` row. Migration `0016_manual_super_admin_provisioning.sql` revokes browser execution of the legacy first-owner bootstrap RPC. Public self-registration is disabled. The Super Admin and authorized Admin create later accounts through the server-only Auth Admin API using `createUser` with `email_confirm: true`; this does not send invitation or confirmation email. See `docs/ADMIN-SUPABASE-SETUP.md` for exact steps.

The single canonical migration set is `supabase/migrations`; do not keep a mirrored migration directory. `pnpm db:push` invokes `supabase db push --remote` against the linked hosted project. Apply to an empty staging project first. Add real branches, branch locations, cashboxes, device registrations, hashed device tokens and offline quotas before enrolling a branch machine. Never use the demo MAIN branch as a production branch without confirming its identity.

For local Worker development, copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars`. Use `SUPABASE_SECRET_KEY` (`sb_secret_...`) only in this Worker secret file or Cloudflare secret storage. `SUPABASE_SERVICE_ROLE_KEY` remains supported for legacy projects only.

## Local development commands

Run `corepack enable`, `corepack prepare pnpm@10.20.0 --activate`, and `pnpm install` from the repository root. Create `apps/admin/.env.local` and `apps/store/.env.local` from their respective `.env.local.example` files. Add `NEXT_PUBLIC_R2_PUBLIC_URL` to the Admin file when product images are configured. The Next.js apps read environment variables from their own app folder. The Worker reads `apps/api/.dev.vars`. Use separate terminals for `pnpm dev:api`, `pnpm dev:admin`, `pnpm dev:store`, `pnpm dev:branch`, and `pnpm dev:server`. Electron packaging and its SQLite native module must be built/tested on the target Windows architecture.

## Migration application and release gate

The repository currently includes migrations `0001_core.sql` through `0020_biggest_unpublish_placeholder_policies.sql`. Apply them to an empty staging project first, not directly to production. Exercise each role and every sensitive RPC, then run inventory concurrency, order idempotency, offline event replay, backup decryption and restore tests. The source archive has not been applied to a live database or signed/built on Windows.


## Storefront public configuration

Copy `apps/store/.env.local.example` to `apps/store/.env.local`. Set `NEXT_PUBLIC_API_URL` to the deployed Worker URL and `NEXT_PUBLIC_STORE_URL` to the final HTTPS store domain. Set only the official brand WhatsApp/Instagram/Facebook/TikTok URLs; blank values are intentionally hidden rather than displaying fake contact accounts. In Worker secrets, configure `STORE_WHATSAPP_NUMBER` without a plus sign if you want the successful checkout to open the brand WhatsApp conversation. Do not publish the example phone number or the localhost URL.

The public catalogue requires real model photos in R2, valid active variants and stock in the selected policy locations. If no image is uploaded to a model, the Worker omits that model from the live catalogue. No static sample products, prices or stock are provided as a fallback.

## The local server's cloud connection (replication)

The local server pulls a full copy of the cloud database and then keeps up with it, so it needs a
Postgres connection string for the Supabase project, not the API URL and not the API keys.

- Use the pooler, not the direct database host. The direct host (`db.<ref>.supabase.co`) often has no
  A record for a shop's network, while the pooler always answers.
- The pooler host is `aws-1-<region>.pooler.supabase.com` for projects created on the current platform
  and `aws-0-<region>.pooler.supabase.com` for older ones. Getting the generation wrong looks like a
  credentials problem but is not: `aws-0` answers `(ENOTFOUND) tenant/user postgres.<ref> not found`
  while `aws-1` reaches the project and asks for the password. The project's region is on its settings
  page; for BIGGEST it is `eu-west-1`.
- The user name is `postgres.<project-ref>`, the database is `postgres`, and the password is the
  project's database password (Project Settings → Database → Reset database password if it is lost;
  it cannot be read back from the dashboard or the management API).
- Prefer port `5432` (session mode) for the replica. The copy runs inside one repeatable-read
  transaction and the catch-up reads a snapshot bound, so a session-mode connection keeps every
  statement on the same backend. Port `6543` (transaction mode) works for single statements but is
  not the right default for a long copy.
- Always `sslmode=require`. Put the string in the server's settings screen, not in a file in the repo.
