/**
 * Housekeeping that has to happen even when nobody is watching.
 *
 * Checkout reserves stock for a limited time. The database has the function that releases
 * expired reservations and cancels the stale pending orders, but nothing in the suite called
 * it, so abandoned checkouts would hold their units for ever. This runs it from the storefront's
 * server path, at most once every five minutes per instance, and never blocks a page if it fails.
 */
const INTERVAL_MS = 5 * 60 * 1000;
let lastRun = 0;

export async function releaseExpiredReservations(): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  const now = Date.now();
  if (now - lastRun < INTERVAL_MS) return;
  lastRun = now;
  try {
    await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/release_expired_store_reservations`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    /* best effort: a failed sweep must never break the shop */
  }
}
