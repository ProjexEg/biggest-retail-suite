import { normalizeCategories, normalizeProducts } from './catalog';
import type { Product, StoreCategory } from './catalog';
import type { StoreBranch, StorefrontConfig } from './storefront';

import { getPublicApiBase } from './store-env';
import { releaseExpiredReservations } from './maintenance';

const apiBase = getPublicApiBase();

export async function getServerStoreData(): Promise<{ products: Product[]; categories: StoreCategory[]; config: StorefrontConfig; branches: StoreBranch[]; live: boolean }> {
  void releaseExpiredReservations();
  if (!apiBase) return { products: [], categories: [], config: {}, branches: [], live: false };
  try {
    const [catalogResponse, configResponse] = await Promise.all([
      fetch(`${apiBase}/v1/store/catalog`, { next: { revalidate: 15, tags: ['storefront'] }, signal: AbortSignal.timeout(10_000) }),
      fetch(`${apiBase}/v1/storefront/public`, { next: { revalidate: 15, tags: ['storefront'] }, signal: AbortSignal.timeout(10_000) }),
    ]);
    const [catalog, storefront] = await Promise.all([
      catalogResponse.ok ? catalogResponse.json() : Promise.resolve({}),
      configResponse.ok ? configResponse.json() : Promise.resolve({}),
    ]);
    return {
      products: normalizeProducts(catalog.products),
      categories: normalizeCategories(catalog.categories),
      config: storefront.config || {},
      branches: Array.isArray(storefront.branches) ? storefront.branches : [],
      live: catalogResponse.ok,
    };
  } catch {
    return { products: [], categories: [], config: {}, branches: [], live: false };
  }
}


export async function getServerStorefront(): Promise<{ config: StorefrontConfig; branches: StoreBranch[] }> {
  if (!apiBase) return { config: {}, branches: [] };
  try {
    const response = await fetch(`${apiBase}/v1/storefront/public`, { next: { revalidate: 15, tags: ['storefront'] }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return { config: {}, branches: [] };
    const data = await response.json();
    return { config: data.config || {}, branches: Array.isArray(data.branches) ? data.branches : [] };
  } catch { return { config: {}, branches: [] }; }
}

export async function getServerProduct(slug: string): Promise<Product | undefined> {
  const { products } = await getServerStoreData();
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
