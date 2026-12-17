import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData } from '@/lib/store-api';
export const metadata: Metadata = { title: 'البحث في المنتجات', robots: { index: false, follow: true } };
export const revalidate = 60;
export default async function SearchPage() {
  const initial = await getServerStoreData();
  return <CatalogView title="نتائج البحث" subtitle="ابحث عن اسم القطعة أو كود الموديل." initialQuery="" initial={initial}/>;
}
