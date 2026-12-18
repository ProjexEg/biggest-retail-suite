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
export async function getServerStoreData(slice?: { page: number; size: number }): Promise<{ products: Product[]; categories: StoreCategory[]; config: StorefrontConfig; branches: StoreBranch[]; returnsWindowDays: number; live: boolean; total?: number; pages?: number }> {
  void releaseExpiredReservations();
  const path = slice ? `/v1/store/catalog?page=${slice.page}&size=${slice.size}` : '/v1/store/catalog';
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
  const { products, live } = await getServerStoreData();
  if (!live) throw new Error('CATALOG_PRODUCT_LOOKUP_UNAVAILABLE');
  return products.find(product => product.slug === slug || product.id === slug || product.code.toLowerCase() === slug.toLowerCase());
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
