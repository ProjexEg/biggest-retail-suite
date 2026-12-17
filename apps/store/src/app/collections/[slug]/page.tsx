import { connection } from 'next/server';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CatalogView } from '@/components/catalog-view';
import { ShareButton } from '@/components/share-button';
import { CollectionRatings, SaveCollection } from '@/components/collection-ratings';
import { getCollectionRatings } from '@/lib/ratings';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
// The middleware generates a fresh CSP nonce per document. Only the data fetches are cached.
function normalizeSlug(raw: string): string {
  try { return decodeURIComponent(raw).trim().toLowerCase(); }
  catch { return raw.trim().toLowerCase(); }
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
  await connection();
  const { slug } = await params;
  const [initial, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const { categories } = initial;
  const wanted = normalizeSlug(slug);
  const category = categories.find(item => item.slug.toLowerCase() === wanted);
  if (!initial.live) throw new Error('CATALOG_COLLECTION_LOOKUP_UNAVAILABLE');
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
