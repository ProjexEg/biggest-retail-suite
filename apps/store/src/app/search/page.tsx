import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData } from '@/lib/store-api';
export const metadata: Metadata = { title: 'البحث في المنتجات', robots: { index: false, follow: true } };
// The search itself runs in the browser; the document is the catalogue shell, so it is built once and reused.
export const revalidate = 300;
export default async function SearchPage() {
  const initial = await getServerStoreData();
  return <CatalogView title="نتائج البحث" subtitle="ابحث عن اسم القطعة أو كود الموديل." initialQuery="" initial={initial}/>;
}
