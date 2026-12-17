import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CatalogView } from '@/components/catalog-view';
import { ShareButton } from '@/components/share-button';
import { CollectionRatings, SaveCollection } from '@/components/collection-ratings';
import { getCollectionRatings } from '@/lib/ratings';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
// Rendered once and served from the cache until a product or category edit clears it (see /api/revalidate);
// the window is only the backstop for an edit whose call never arrived.
export const revalidate = 60;
// Same reason as the product page: a parameterised route is only prerendered when the build knows the values.
export async function generateStaticParams() {
  const { categories } = await getServerStoreData();
  return categories.map((category) => ({ slug: encodeURIComponent(category.slug) }));
}
// A shared link can arrive percent-encoded (WhatsApp and most share sheets do it) or with stray
// spaces or different case. Match the way the product page already does, so sharing never 404s.
function normalizeSlug(raw: string): string {
  let value = raw;
  try { value = decodeURIComponent(raw); } catch { /* keep the raw value */ }
  return value.trim().toLowerCase();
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
  const [initial, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const { categories } = initial;
  const wanted = normalizeSlug(slug);
  const category = categories.find(item => item.slug.toLowerCase() === wanted);
  if (!category) notFound();
  const brand = config.brand?.name || 'BIGGEST';
  const ratings = await getCollectionRatings(category.slug);
  return <CatalogView title={category.name} subtitle={category.description || `تسوق ${category.name} الرجالي بمقاسات كبيرة من ${brand}.`} initialCategory={category.slug} initial={initial}
    headingExtra={<>
      <div className="collection-share-row">
        <SaveCollection slug={category.slug} title={category.name} />
        <ShareButton path={`/collections/${category.slug}`} title={`${category.name} من ${brand}`} label="شارك التجميعة" />
      </div>
      <CollectionRatings slug={category.slug} initial={ratings} />
    </>} />;
}
