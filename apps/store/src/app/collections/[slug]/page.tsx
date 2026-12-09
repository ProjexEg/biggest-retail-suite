import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData, getServerStorefront } from '@/lib/store-api';
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const [initial, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const { categories } = initial;
  const category = categories.find(item => item.slug === slug);
  if (!category) return { title: 'تصنيف غير متاح', robots: { index: false, follow: true } };
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `${category.name} رجالي بمقاسات كبيرة | ${brand}`, description: category.description || `تسوق ${category.name} رجالي بمقاسات كبيرة من ${brand}.`, alternates: { canonical: `/collections/${encodeURIComponent(category.slug)}` } };
}
export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [initial, { config }] = await Promise.all([getServerStoreData(), getServerStorefront()]);
  const { categories } = initial;
  const category = categories.find(item => item.slug === slug);
  if (!category) notFound();
  const brand = config.brand?.name || 'BIGGEST';
  return <CatalogView title={category.name} subtitle={category.description || `تسوق ${category.name} الرجالي بمقاسات كبيرة من ${brand}.`} initialCategory={slug} initial={initial}/>;
}
