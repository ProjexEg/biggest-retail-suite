// Request limits and body caps for the API.
//
// One counter, bucketed by window so a key expires on its own: an in-memory window inside this Worker
// instance. It is exact for everything this instance sees and costs nothing outside it.
//
// The count used to be mirrored into Workers KV so a limit would hold across instances too. That meant a
// KV read and a KV write on every /v1 request, which put the account's free-tier write allowance at 99%
// on 17 December for a guarantee the in-memory window already gave inside each instance. The counter is
// memory only now: a limit holds per instance, not across the whole edge.

const memory = new Map<string, number[]>();
// A ceiling, not a reset. The map used to be emptied whole the moment it passed 5000 keys, and every key in it is
// written by a caller (the device token is a header). Sending 5000 made-up device tokens therefore cleared every
// counter in the instance - the order and the tracking budgets with them - for the price of 5000 requests. Past the
// ceiling the keys that have gone longest without a hit are dropped instead, so a flood costs the counters nobody is
// using and never the one being watched.
export const RATE_LIMIT_MAX_KEYS = 20_000;

// Re-inserting on every hit keeps the map ordered by last use, which is what makes the eviction below drop the
// quietest key rather than an active one.
function remember(key: string, times: number[]) {
  memory.delete(key);
  memory.set(key, times);
  if (memory.size <= RATE_LIMIT_MAX_KEYS) return;
  for (const oldest of memory.keys()) {
    if (memory.size <= RATE_LIMIT_MAX_KEYS) break;
    memory.delete(oldest);
  }
}

export async function hitRateLimit(key: string, max = 60, windowMs = 60_000): Promise<boolean> {
  const now = Date.now();
  const recent = (memory.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    remember(key, recent);
    return false;
  }
  recent.push(now);
  remember(key, recent);

  return true;
}

/** The budget for a path: the sync endpoints carry the branch program, the store's order endpoints are public. */
export function limitForPath(path: string): { perIp: number; perDevice: number; windowMs: number } {
  if (path.startsWith('/v1/sync')) return { perIp: 300, perDevice: 600, windowMs: 60_000 };
  if (path.startsWith('/v1/store/orders') || path.startsWith('/v1/store/order-status')) return { perIp: 30, perDevice: 30, windowMs: 60_000 };
  if (path.startsWith('/v1/admin/staff/credentials') || path.startsWith('/v1/server-operator/reset-password')) return { perIp: 10, perDevice: 10, windowMs: 60_000 };
  return { perIp: 240, perDevice: 240, windowMs: 60_000 };
}

export const MAX_BODY_BYTES = 512 * 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_MULTIPART_BYTES = MAX_IMAGE_BYTES + 64 * 1024;

export function isImageUpload(method: string, path: string, contentType?: string): boolean {
  return method === 'POST' && /^multipart\/form-data(?:;|$)/i.test(contentType || '') &&
    (path === '/v1/admin/storefront/media' || /^\/v1\/admin\/models\/[^/]+\/images$/.test(path));
}

export function bodyCapForRequest(method: string, path: string, contentType?: string): number {
  return isImageUpload(method, path, contentType) ? MAX_IMAGE_MULTIPART_BYTES : MAX_BODY_BYTES;
}

/** A declared body larger than the cap is refused before it is read. */
export function bodyTooLarge(contentLength: string | null | undefined, max = MAX_BODY_BYTES): boolean {
  const declared = Number(contentLength || 0);
  return Number.isFinite(declared) && declared > max;
}
