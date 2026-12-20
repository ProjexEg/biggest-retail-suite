import type { MetadataRoute } from 'next';
import { getServerStoreData, getServerProductSlugs, getStoreBaseUrl } from '@/lib/store-api';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getStoreBaseUrl();
  const routes = ['', '/shop', '/new-arrivals', '/offers', '/collections', '/about', '/contact', '/branches', '/shipping-returns', '/size-guide'];
  // No lastModified on the fixed pages: a date that is "now" on every request tells a crawler nothing and, once it
  // learns the dates are noise, the real ones on the product pages stop being believed too.
  const staticEntries = routes.map(route => ({ url: `${base}${route}`, changeFrequency: route === '' ? 'daily' as const : 'weekly' as const, priority: route === '' ? 1 : 0.7 }));
  const [{ products, categories }, pieces] = await Promise.all([getServerStoreData({ page: 1, size: 60 }), getServerProductSlugs()]);
  // Only list collections a visitor can browse; an empty collection in the sitemap sends Google to a dead grid.
  const browsable = categories.filter(category => products.some(product => product.categorySlug === category.slug || product.category === category.name));
  const categoryEntries = browsable.map(category => ({ url: `${base}/collections/${encodeURIComponent(category.slug)}`, lastModified: category.updatedAt ? new Date(category.updatedAt) : new Date(), changeFrequency: 'weekly' as const, priority: 0.7 }));
  const productEntries = (pieces.length ? pieces : products.map(product => ({ slug: product.slug, updatedAt: product.updatedAt || product.createdAt || null }))).map(piece => ({ url: `${base}/products/${encodeURIComponent(piece.slug)}`, lastModified: piece.updatedAt ? new Date(piece.updatedAt) : new Date(), changeFrequency: 'weekly' as const, priority: 0.8 }));
  return [...staticEntries, ...categoryEntries, ...productEntries];
}
