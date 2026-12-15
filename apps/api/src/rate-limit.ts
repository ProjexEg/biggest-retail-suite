// Request limits and body caps for the API.
//
// The counters live in the RATE_LIMIT KV namespace when it is bound, so they hold across Worker
// instances; without the binding they fall back to an in-memory window inside one instance. Both paths
// are bucketed by window, so a key expires on its own and the store never grows without bound.

export type RateLimitEnv = { RATE_LIMIT?: { get(k: string): Promise<string | null>; put(k: string, v: string, o?: { expirationTtl?: number }): Promise<unknown> } };

const memory = new Map<string, number[]>();

export async function hitRateLimit(env: RateLimitEnv, key: string, max = 60, windowMs = 60_000): Promise<boolean> {
  const kv = env.RATE_LIMIT;
  if (kv) {
    const bucket = Math.floor(Date.now() / windowMs);
    const kvKey = `rl:${key}:${bucket}`;
    try {
      const current = Number((await kv.get(kvKey)) || 0);
      if (current >= max) return false;
      await kv.put(kvKey, String(current + 1), { expirationTtl: Math.max(60, Math.ceil(windowMs / 1000) * 2) });
      return true;
    } catch { /* fall through to the in-memory window rather than failing the request */ }
  }
  const now = Date.now();
  const current = (memory.get(key) || []).filter((t) => now - t < windowMs);
  if (current.length >= max) return false;
  current.push(now);
  memory.set(key, current);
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

/** A declared body larger than the cap is refused before it is read. */
export function bodyTooLarge(contentLength: string | null | undefined): boolean {
  const declared = Number(contentLength || 0);
  return Number.isFinite(declared) && declared > MAX_BODY_BYTES;
}
