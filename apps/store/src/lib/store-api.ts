import { normalizeCategories, normalizeProducts } from './catalog';
import type { Product, StoreCategory } from './catalog';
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

export async function getServerStoreData(): Promise<{ products: Product[]; categories: StoreCategory[]; config: StorefrontConfig; branches: StoreBranch[]; live: boolean }> {
  void releaseExpiredReservations();
  const [catalog, storefront] = await Promise.all([loadPublicData('/v1/store/catalog'), getServerStorefront()]);
  return { products: normalizeProducts(catalog?.products), categories: normalizeCategories(catalog?.categories), ...storefront, live: Array.isArray(catalog?.products) };
}

export async function getServerStorefront(): Promise<{ config: StorefrontConfig; branches: StoreBranch[] }> {
  const data = await loadPublicData('/v1/storefront/public');
  return { config: data?.config || {}, branches: Array.isArray(data?.branches) ? data.branches : [] };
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
