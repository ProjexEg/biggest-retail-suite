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
export async function getServerStoreData(slice?: { page: number; size: number; newOnly?: boolean; category?: string }): Promise<{ products: Product[]; categories: StoreCategory[]; config: StorefrontConfig; branches: StoreBranch[]; returnsWindowDays: number; live: boolean; total?: number; pages?: number }> {
  void releaseExpiredReservations();
  const query = new URLSearchParams();
  if (slice) { query.set('page', String(slice.page)); query.set('size', String(slice.size)); }
  // "وصل حديثًا" is a filtered view of the same catalogue, so the API filters it: a page-one slice of everything is
  // the wrong list for it, and the count it prints before the browser catches up is wrong with it.
  if (slice?.newOnly) query.set('new', '1');
  if (slice?.category) query.set('category', slice.category);
  const path = `/v1/store/catalog${query.toString() ? `?${query}` : ''}`;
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

export async function getServerProduct(slug: string): Promise<Product | undefined> {
  // The API answers for one slug. The lookup used to download the whole catalogue, and it runs on every product page
  // and again inside generateMetadata.
  const catalog = await loadPublicData(`/v1/store/catalog?slug=${encodeURIComponent(slug)}`);
  if (!Array.isArray(catalog?.products)) throw new Error('CATALOG_PRODUCT_LOOKUP_UNAVAILABLE');
  return normalizeProducts(catalog.products)[0];
}

export function getStoreBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_STORE_URL?.trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_STORE_URL is required in production for canonical URLs, sitemap and structured data.');
  }
  const value = configured || 'http://localhost:3001';
  const parsed = new URL(value);
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new Error('NEXT_PUBLIC_STORE_URL must use HTTPS in production.');
  }
  return parsed.origin + parsed.pathname.replace(/\/$/, '');
}
