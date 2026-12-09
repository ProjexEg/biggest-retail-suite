# Architecture & Data Flow

## Cloud

Admin + Storefront (Next.js) → Cloudflare Worker API → Supabase PostgreSQL. Images and archived files live in Cloudflare R2. Keep the API provider-agnostic so PostgreSQL can move to another host.

## Branch runtime

Electron main process owns SQLite and a loopback HTTP API. Renderer never connects directly to Supabase. Sale commit, stock ledger entries, customer upsert and Outbox event are one SQLite transaction. Sync worker uploads batches with idempotency keys and pulls changes using a per-device cursor. Local data includes this branch's stock, sales, customers and the read-only catalog/prices.

## Conflict policy

- Sales, returns, stock movements and attendance are append-only events.
- Product/catalog/price/config changes are cloud-authoritative and versioned.
- Customer identity is normalized phone number; cross-branch duplicates merge centrally while preserving aliases.
- Inventory is a ledger, not an editable quantity. Reservations are cloud-atomic; offline sales consume a preallocated branch quota.
- Device timestamps are stored alongside server timestamps; suspicious clock drift is flagged.

## Local server

Server Agent pulls acknowledged change batches over HTTPS, writes a local PostgreSQL mirror, performs daily encrypted backups, weekly immutable Excel exports, retention rotation and health checks. A replica is not a substitute for tested backups.

## Scalability and cost

Static storefront catalog snapshots, WebP derivatives, cursor pagination, batched sync, push notifications with periodic fallback, SQL transactions, selective indexes, local report generation. Monitor usage and back off noncritical sync at 80% of quota.
