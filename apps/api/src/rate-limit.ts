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

export async function hitRateLimit(key: string, max = 60, windowMs = 60_000): Promise<boolean> {
  const now = Date.now();
  const recent = (memory.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    memory.set(key, recent);
    return false;
  }
  recent.push(now);
  memory.set(key, recent);
  if (memory.size > 5000) memory.clear();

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
