import { normalizeCategories, normalizeProducts, setCurrency } from './catalog';
import type { Product, StoreCategory } from './catalog';
import { DEFAULT_RETURN_WINDOW_DAYS } from './storefront';
import type { StoreBranch, StorefrontConfig } from './storefront';

import { getPublicApiBase } from './store-env';
import { releaseExpiredReservations } from './maintenance';

const apiBase = getPublicApiBase();

async function loadPublicData(path: string) {
  if (!apiBase) return null;
  try {
    const response = await fetch(`${apiBase}${path}`, { next: { revalidate: 15, tags: ['storefront'] }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) { console.error('[store] public data unavailable', { path, status: response.status, requestId: response.headers.get('X-Request-Id') }); return null; }
    return await response.json();
  } catch (error) { console.error('[store] public data request failed', { path, error }); return null; }
}

// A listing page asks the API for the page it shows: the first paint must not carry the whole catalogue.
// Product lookup still uses the full catalogue, because it has to find any piece by slug.
export async function getServerStoreData(slice?: { page: number; size: number; newOnly?: boolean; category?: string }, filters?: { category?: string; fit?: string; color?: string; q?: string; offers?: boolean; sort?: string }): Promise<{ products: Product[]; categories: StoreCategory[]; config: StorefrontConfig; branches: StoreBranch[]; returnsWindowDays: number; live: boolean; total?: number; pages?: number }> {
  void releaseExpiredReservations();
  const params = new URLSearchParams();
  if (slice) { params.set('page', String(slice.page)); params.set('size', String(slice.size)); }
  // "وصل حديثًا" is a filtered view of the same catalogue, so the API filters it: a page-one slice of everything is
  // the wrong list for it, and the count it prints before the browser catches up is wrong with it. A category asked
  // for in the slice is the same request as one asked for in the filters.
  if (slice?.newOnly) params.set('new', '1');
  if (slice?.category) params.set('category', slice.category);
  if (filters?.category) params.set('category', filters.category);
  if (filters?.fit) params.set('fit', filters.fit);
  if (filters?.color) params.set('color', filters.color);
  if (filters?.q) params.set('q', filters.q);
  if (filters?.offers) params.set('offers', '1');
  if (filters?.sort) params.set('sort', filters.sort);
  const query = params.toString();
  const path = `/v1/store/catalog${query ? `?${query}` : ''}`;
  const [catalog, storefront] = await Promise.all([loadPublicData(path), getServerStorefront()]);
  return { products: normalizeProducts(catalog?.products), categories: normalizeCategories(catalog?.categories), ...storefront, live: Array.isArray(catalog?.products), total: typeof catalog?.total === 'number' ? catalog.total : undefined, pages: typeof catalog?.pages === 'number' ? catalog.pages : undefined };
}

export async function getServerStorefront(): Promise<{ config: StorefrontConfig; branches: StoreBranch[]; returnsWindowDays: number }> {
  const data = await loadPublicData('/v1/storefront/public');
  // Every price on a server-rendered page is formatted after this point, so the currency is settled here.
  setCurrency(data?.config?.brand?.currency);
  const days = Number(data?.returnsWindowDays);
  return { config: data?.config || {}, branches: Array.isArray(data?.branches) ? data.branches : [], returnsWindowDays: Number.isFinite(days) && days >= 0 ? days : DEFAULT_RETURN_WINDOW_DAYS };
}

// One product, not the catalogue: the page used to read every published piece to find one slug, which is the whole
// document again on every product view. The API answers with the piece the address bar named.
export async function getServerProduct(slug: string): Promise<Product | undefined> {
  if (!apiBase) throw new Error('CATALOG_PRODUCT_LOOKUP_UNAVAILABLE');
  const response = await fetch(`${apiBase}/v1/store/product?slug=${encodeURIComponent(slug)}`, { next: { revalidate: 15, tags: ['storefront'] }, signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error('CATALOG_PRODUCT_LOOKUP_UNAVAILABLE');
  const body = await response.json().catch(() => ({}));
  return normalizeProducts(body.product ? [body.product] : [])[0];
}

// The sitemap needs one line per published piece, not the catalogue with its variants and stock.
export async function getServerProductSlugs(): Promise<{ slug: string; updatedAt: string | null }[]> {
  if (!apiBase) return [];
  try {
    const response = await fetch(`${apiBase}/v1/store/sitemap`, { next: { revalidate: 900, tags: ['storefront'] }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return [];
    const body = await response.json().catch(() => ({}));
    return Array.isArray(body.products) ? body.products : [];
  } catch { return []; }
}

export function getStoreBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_STORE_URL?.trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_STORE_URL is required in production for canonical URLs, sitemap and structured data.');
  }
  const value = configured || 'http://localhost:3001';
  const parsed = new URL(value);
  // A local build (LOCAL-STACK.md) serves the store on http://localhost:3001; only a real host has to be https.
  const loopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]';
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:' && !loopback) {
    throw new Error('NEXT_PUBLIC_STORE_URL must use HTTPS in production.');
  }
  return parsed.origin + parsed.pathname.replace(/\/$/, '');
}
