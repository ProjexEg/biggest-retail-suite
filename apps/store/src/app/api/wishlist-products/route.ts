import { NextRequest, NextResponse } from 'next/server';

// The wishlist can hold an id the page has nothing to draw: a piece saved before the shop kept snapshots, or one saved
// on another device's copy. The shop answers a single piece by id, but that call has to come back through this origin:
// the public API does not open its answer to a cross-origin read, and the product pages are rendered on the server so
// they never needed it to. This route asks server-side, keeps the ids bounded, and returns only what a card draws.
const API = (process.env.NEXT_PUBLIC_API_URL || process.env.API_URL || '').replace(/\/$/, '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({} as { ids?: unknown }));
  const ids = Array.isArray(body?.ids)
    ? (body.ids as unknown[]).filter((id): id is string => typeof id === 'string' && UUID.test(id)).slice(0, 20)
    : [];
  if (!ids.length) return NextResponse.json({ products: [], missing: [] });
  if (!API) return NextResponse.json({ products: [], missing: [], error: 'not_configured' }, { status: 503 });

  const products: unknown[] = [];
  const missing: string[] = [];
  await Promise.all(ids.map(async (id) => {
    try {
      const response = await fetch(`${API}/v1/store/product?slug=${encodeURIComponent(id)}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (response.ok) {
        const payload = await response.json().catch(() => null);
        if (payload?.product?.id) products.push(payload.product);
      } else if (response.status === 404) {
        missing.push(id);
      }
    } catch { /* an unreachable shop drops nothing: the piece stays saved and is tried again next visit */ }
  }));
  return NextResponse.json({ products, missing });
}
