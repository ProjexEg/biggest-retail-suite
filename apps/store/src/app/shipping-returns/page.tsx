import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerStorefront } from '@/lib/store-api';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: { absolute: `الشحن والاستبدال والاسترجاع | ${brand}` }, description: 'اطلع على سياسات التوصيل والاستبدال والاسترجاع وطرق الدفع المعتمدة من المتجر.', alternates: { canonical: '/shipping-returns' } };
}
const jsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');

const arabicDate = (value: string) => { try { return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)); } catch { return value; } };

export default async function ShippingReturnsPage() {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  const policies = config.policies || {};
  const items = ([['shipping', 'الشحن والتوصيل', policies.shipping], ['exchange', 'الاستبدال', policies.exchange], ['returns', 'الاسترجاع', policies.returns], ['payment', 'الدفع', policies.payment]] as [string, string, unknown][])
    .filter((item): item is [string, string, string] => typeof item[2] === 'string' && item[2].trim().length > 0);
  const faq = items.map(([, title, body]) => ({ '@type': 'Question', name: title, acceptedAnswer: { '@type': 'Answer', text: body } }));
  return (
    <main className="content-page policy-page" dir="rtl">
      <div className="content-title"><span className="fashion-kicker">CUSTOMER POLICIES</span><h1>{policies.pageTitle || 'الشحن والاستبدال والاسترجاع'}</h1><p>{policies.pageIntro || `السياسات المعتمدة لدى ${brand}. نوضّح لك كل خطوة قبل الطلب وبعده.`}{policies.lastUpdated ? ` آخر تحديث: ${arabicDate(policies.lastUpdated)}.` : ''}</p></div>
      {items.length > 1 && <nav className="policy-toc" aria-label="أقسام الصفحة">{items.map(([key, title]) => <a key={key} href={`#${key}`}>{title}</a>)}</nav>}
      {items.length > 0 ? (
        <div className="policy-list">{items.map(([key, title, body], i) => <section key={key} id={key}><small>0{i + 1}</small><div><h2>{title}</h2><p>{body}</p></div></section>)}</div>
      ) : <div className="catalog-notice">لم تُنشر السياسات التفصيلية بعد. تواصل معنا وسنوضح لك كل التفاصيل قبل إتمام الطلب.</div>}
      <section className="policy-help">
        <h2>{policies.trackingTitle || 'كيف أتابع طلبي؟'}</h2>
        <p>{policies.trackingBody || <>من صفحة <Link href="/account">متابعة الطلب</Link> تقدر تتابع حالة طلبك (تم الاستلام، مؤكد، قيد التجهيز، تم الشحن، تم التسليم) وحالة الدفع والشحن. تأكيد الطلب يتم عبر واتساب، و<b>فتح المحادثة أو إرسال الرسالة لا يعني تسجيل الدفع</b>؛ يُسجَّل الدفع فقط بعد مراجعته من فريقنا.</>}</p>
        <div className="policy-actions"><Link href="/account" className="fashion-button dark">تتبع طلبي</Link><Link href="/contact" className="fashion-button">تواصل معنا</Link><Link href="/size-guide" className="fashion-button">دليل المقاسات</Link></div>
      </section>
      {faq.length > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq }) }} />}
    </main>
  );
}
