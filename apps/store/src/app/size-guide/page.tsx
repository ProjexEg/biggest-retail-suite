import Link from 'next/link';
import type { Metadata } from 'next';
import { getServerStorefront } from '@/lib/store-api';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: config.seo?.pages?.sizeGuide?.title || 'دليل المقاسات الرجالي الكبيرة', description: config.seo?.pages?.sizeGuide?.description || 'دليل قياسات ملابس الرجال الكبيرة بالسنتيمتر. قارن قياسات الصدر والوسط والطول قبل اختيار المقاس.', alternates: { canonical: '/size-guide' } };
}
const COLUMN_LABELS: Record<string, string> = { size: 'المقاس', chest: 'الصدر', waist: 'الوسط', length: 'الطول', shoulder: 'الكتف', hip: 'الأرداف', sleeve: 'طول الكم', inseam: 'طول الساق', neck: 'الرقبة' };
const columnLabel = (key: string) => COLUMN_LABELS[key.trim().toLowerCase()] || key;

const DEFAULT_TIPS: [string, string][] = [
  ['الصدر', 'قِس حول أعرض جزء من الصدر مع إبقاء الشريط أفقيًا وغير مشدود.'],
  ['الوسط', 'قِس حول أضيق جزء من الوسط أو عند موضع البنطلون الذي تفضله.'],
  ['الأكتاف', 'من حافة الكتف إلى الحافة الأخرى عبر الظهر.'],
  ['الطول', 'من أعلى الكتف حتى الطول الذي تفضله للقميص أو التيشيرت.'],
];

/** "cm" in an Arabic sentence reads like a leftover from the database; show the Arabic word instead. */
const unitLabel = (unit?: string) => {
  const value = String(unit || 'cm').trim();
  return /^cm$/i.test(value) ? 'السنتيمتر' : /^inch(es)?$|^in$/i.test(value) ? 'البوصة' : value;
};

export default async function SizeGuidePage() {
  const { config } = await getServerStorefront();
  const guide = config.size_guide || {};
  const sizes = Array.isArray(guide.sizes) ? guide.sizes.filter((size: unknown): size is string => typeof size === 'string' && size.trim().length > 0) : [];
  const rows = Array.isArray(guide.rows) ? guide.rows : [];
  // The office writes the measuring steps; the built-in four are only the shape a shop that has not written any gets.
  const written = Array.isArray(guide.tips) ? guide.tips.filter((tip: any) => tip && typeof tip.title === 'string' && typeof tip.text === 'string' && tip.title.trim() && tip.text.trim()).map((tip: any) => [String(tip.title), String(tip.text)] as [string, string]) : [];
  const tips = written.length ? written : DEFAULT_TIPS;
  return (
    <main className="content-page size-guide-page" dir="rtl">
      <div className="content-title"><span className="fashion-kicker">BIG & TALL FIT GUIDE</span><h1>دليل المقاسات الكبيرة</h1><p>{guide.guideIntro || `اختر مقاسك بثقة قبل الطلب. القياسات بوحدة ${unitLabel(guide.unit)}.`}</p></div>
      <div className="size-guide-card">
        <div className="size-guide-head"><b>جدول المقاسات</b><small>القياسات بـ {unitLabel(guide.unit)}</small></div>
        {rows.length > 0 ? (
          <div className="size-table-scroll"><table><thead><tr>{Object.keys(rows[0]).map((key) => <th key={key}>{columnLabel(key)}</th>)}</tr></thead><tbody>{rows.map((row: Record<string, unknown>, index: number) => <tr key={index}>{Object.values(row).map((value, i) => <td key={i}>{String(value)}</td>)}</tr>)}</tbody></table></div>
        ) : sizes.length > 0 ? (
          <div className="big-size-chips">{sizes.map((size: string) => <span key={size}>{size}</span>)}</div>
        ) : <div className="catalog-empty">لم يُنشر جدول المقاسات بعد. تواصل معنا وسنساعدك في اختيار المقاس المناسب قبل الطلب.</div>}
        <p>{guide.note || 'القياسات تقريبية وقد تختلف قليلًا حسب القصّة. إذا كنت بين مقاسين فاختر الأكبر لراحة أفضل.'}</p>
      </div>
      <section className="how-to-measure">
        <h2>كيف تقيس نفسك؟</h2>
        <ol>{tips.map(([title, text]) => <li key={title}><b>{title}</b><span>{text}</span></li>)}</ol>
        <p>{guide.helpNote || <>استخدم شريط قياس مرنًا فوق ملابس خفيفة، وقِس نفسك أمام مرآة أو بمساعدة شخص آخر. لو احتجت مساعدة في اختيار المقاس <Link href="/contact">تواصل معنا</Link> أو <Link href="/branches">زر أقرب فرع</Link> لتجربة القطعة.</>}</p>
        <div className="policy-actions"><Link href="/shop" className="fashion-button dark">تسوّق الآن</Link><Link href="/shipping-returns" className="fashion-button">الاستبدال والاسترجاع</Link></div>
      </section>
    </main>
  );
}
