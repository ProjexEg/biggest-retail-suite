import Link from 'next/link';
import type { Metadata } from 'next';
import { getServerStorefront } from '@/lib/store-api';
import { BranchCard } from '@/components/branch-card';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';


export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `فروعنا`, description: `عناوين فروع ${brand} وأرقام التواصل وساعات العمل — ملابس رجالي بمقاسات كبيرة.`, alternates: { canonical: '/branches' } };
}

export default async function BranchesPage() {
  const { config, branches } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return (
    <main className="content-page branches-page" dir="rtl">
      <div className="content-title"><span className="fashion-kicker">OUR BRANCHES</span><h1>فروع {brand}</h1><p>{config.branches?.intro || 'زوروا أقرب فرع لتجربة المقاس واختيار القطعة المناسبة.'}</p></div>
      {branches.length === 0 ? (
        <div className="contact-card-unconfigured">لا توجد فروع معروضة حاليًا. للاستفسار تواصل معنا عبر واتساب أو الهاتف من صفحة <Link href="/contact">تواصل معنا</Link>.</div>
      ) : (
        <div className="branches-grid">{branches.map(branch => <BranchCard key={branch.id} branch={branch} />)}</div>
      )}
    </main>
  );
}
