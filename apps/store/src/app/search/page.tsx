import type { Metadata } from 'next';
import { CatalogView } from '@/components/catalog-view';
import { getServerStoreData } from '@/lib/store-api';
export const metadata: Metadata = { title: 'البحث في المنتجات', robots: { index: false, follow: true } };
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [params, initial] = await Promise.all([searchParams, getServerStoreData()]);
  return <CatalogView title="نتائج البحث" subtitle={params.q ? `نتائج البحث عن: ${params.q}` : 'ابحث عن اسم القطعة أو كود الموديل.'} initialQuery={params.q || ''} initial={initial}/>;
}
