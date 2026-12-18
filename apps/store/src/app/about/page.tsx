import Link from 'next/link';
import type { Metadata } from 'next';
import { getServerStorefront } from '@/lib/store-api';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  const description = config.seo?.pages?.about?.description || config.brand?.description || 'ملابس رجالي بمقاسات كبيرة، مع اهتمام براحة اللبس ووضوح المقاس.';
  const title = config.seo?.pages?.about?.title || 'من نحن';
  return { title, description, alternates: { canonical: '/about' }, openGraph: { title, description, type: 'website', locale: 'ar_EG', url: '/about', images: [{ url: '/brand/logo-black.png', alt: 'BIGGEST' }] } };
}
export default async function AboutPage() {
  const { config, branches } = await getServerStorefront();
  const brand = config.brand || {};
  const name = brand.name || 'BIGGEST';
  const values: { title: string; text: string }[] = Array.isArray(brand.values) ? brand.values.filter((v: any) => v && typeof v.title === 'string' && typeof v.text === 'string' && v.title.trim() && v.text.trim()).slice(0, 4) : [];
  const org = { '@context': 'https://schema.org', '@type': 'ClothingStore', name, description: brand.description || undefined, url: undefined as string | undefined };
  return (
    <main className="story-page content-page" dir="rtl">
      <div className="content-title"><span className="fashion-kicker">ABOUT {name}</span><h1>{brand.aboutTitle || `${name} — ملابس رجالي بمقاسات كبيرة`}</h1><p>{brand.aboutIntro || brand.description || 'علامة متخصصة في الملابس الرجالي بالمقاسات الكبيرة Big & Tall.'}</p></div>
      <div className="story-page-grid">
        <div className="menswear-story-visual"><span>BIG & TALL<br />MEN'S WEAR</span></div>
        <div>
          <span className="fashion-kicker">OUR POINT OF VIEW</span>
          <h2>{brand.tagline || 'مقاسك الحقيقي، بقصّة مضبوطة.'}</h2>
          <p>{brand.brandStory || brand.description || 'نصمّم ونختار قطعًا تناسب الأجسام الكبيرة والطويلة بقصّات مريحة وواضحة المقاس.'}</p>
          {brand.mission && <p>{brand.mission}</p>}
          <div className="policy-actions"><Link href="/shop" className="fashion-button dark">تسوّق المجموعة</Link><Link href="/size-guide" className="fashion-button">دليل المقاسات</Link></div>
        </div>
      </div>
      {(values.length > 0 || branches.length > 0) && (
        <section className="about-facts" aria-label="عن العلامة">
          {branches.length > 0 && <Link href="/branches" className="about-fact"><b>{branches.length}</b><span>{branches.length === 1 ? 'فرع يمكنك زيارته' : 'فروع يمكنك زيارتها'}</span></Link>}
          {values.map((v) => <div className="about-fact" key={v.title}><b>{v.title}</b><span>{v.text}</span></div>)}
        </section>
      )}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(org).replace(/</g, '\\u003c') }} />
    </main>
  );
}
