import { connection } from 'next/server';
import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData } from '@/lib/store-api';
export const metadata: Metadata = { title: 'البحث في المنتجات', robots: { index: false, follow: true } };
// The middleware generates a fresh CSP nonce per document. Only the data fetches are cached.
export default async function SearchPage() {
  await connection();
  const initial = await getServerStoreData();
  return <CatalogView title="نتائج البحث" subtitle="ابحث عن اسم القطعة أو كود الموديل." initialQuery="" initial={initial}/>;
}
