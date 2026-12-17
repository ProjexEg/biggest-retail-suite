import { z } from 'zod';

const pages = new Set(['/', '/shop', '/search', '/collections', '/new-arrivals', '/branches', '/size-guide', '/shipping-returns', '/about', '/contact', '/cart', '/checkout', '/account', '/wishlist']);
const pathIsProduct = (path: string) => path.startsWith('/products/');
const path = z.string().max(173).refine(value => pages.has(value) || /^\/(products|collections)\/[\p{L}\p{M}\p{N}_-]{1,160}$/u.test(value));
export const storeVisitSchema = z.object({
  id: z.string().uuid(), visitor: z.string().uuid(), visit: z.string().uuid(),
  entry: path, path, product: z.string().uuid().optional(),
}).strict().refine(value => pathIsProduct(value.path) === Boolean(value.product));

const MAX_BEACON_BYTES = 2048;
export async function readStoreVisit(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('text/plain')) return;
  if (Number(request.headers.get('content-length')) > MAX_BEACON_BYTES || !request.body) return;
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_BEACON_BYTES);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > buffer.length) { void reader.cancel().catch(() => {}); return; }
      buffer.set(value, offset);
      offset += value.byteLength;
    }
    const parsed = storeVisitSchema.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))));
    return parsed.success ? parsed.data : undefined;
  } catch { return; }
  finally { reader.releaseLock(); }
}
