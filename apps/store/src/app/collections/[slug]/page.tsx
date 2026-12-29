import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
// The middleware generates a fresh CSP nonce per document. Only the data fetches are cached.
function normalizeSlug(raw: string): string {
  try { return decodeURIComponent(raw).trim().toLowerCase(); }
  catch { return raw.trim().toLowerCase(); }
}

// The catalogue moves when an admin changes it, and the console revalidates this page by tag; until then a
// generated copy is served from the edge instead of being rebuilt for every visitor.
export const revalidate = 60;

export async function generateStaticParams() {
  const data = await getServerStoreData({ page: 1, size: 1 });
  return data.categories.map((category) => ({ slug: category.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const [initial, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const { categories } = initial;
  const wanted = normalizeSlug(slug);
  const category = categories.find(item => item.slug.toLowerCase() === wanted);
  if (!category) return { title: 'تصنيف غير متاح', robots: { index: false, follow: true } };
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `${category.name} رجالي بمقاسات كبيرة`, description: category.description || `تسوق ${category.name} رجالي بمقاسات كبيرة من ${brand}.`, alternates: { canonical: `/collections/${category.slug}` } };
}
export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const wanted = normalizeSlug(slug);
  const [initial, { config }] = await Promise.all([getServerStoreData({ page: 1, size: 60 }, { category: wanted }), getServerStorefront()]);
  const { categories } = initial;
  const category = categories.find(item => item.slug.toLowerCase() === wanted);
  if (!initial.live) throw new Error('CATALOG_COLLECTION_LOOKUP_UNAVAILABLE');
  if (!category) notFound();
  const brand = config.brand?.name || 'BIGGEST';
  return <CatalogView title={category.name} subtitle={category.description || `تسوق ${category.name} الرجالي بمقاسات كبيرة من ${brand}.`} initialCategory={category.slug} initial={initial}
  />;
}
