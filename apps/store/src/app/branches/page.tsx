import type { Metadata } from 'next';
import { Clock, MapPin, MessageCircle, Navigation, Phone } from 'lucide-react';
import { getServerStorefront } from '@/lib/store-api';

export const revalidate = 15;

const DAYS: [string, string][] = [['saturday', 'السبت'], ['sunday', 'الأحد'], ['monday', 'الاثنين'], ['tuesday', 'الثلاثاء'], ['wednesday', 'الأربعاء'], ['thursday', 'الخميس'], ['friday', 'الجمعة']];
const https = (v?: string) => { try { const u = new URL(v || ''); return u.protocol === 'https:' ? u.toString() : ''; } catch { return ''; } };
const image = (v?: string) => https(v) || (v && v.startsWith('/') && !v.startsWith('//') ? v : '');
const digits = (v?: string) => String(v || '').replace(/\D/g, '');

export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: `فروعنا | ${brand}`, description: `عناوين فروع ${brand} وأرقام التواصل وساعات العمل — ملابس رجالي بمقاسات كبيرة.`, alternates: { canonical: '/branches' } };
}

export default async function BranchesPage() {
  const { config, branches } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return (
    <main className="content-page branches-page" dir="rtl">
      <div className="content-title"><span className="fashion-kicker">OUR BRANCHES</span><h1>فروع {brand}</h1><p>{config.branches?.intro || 'زوروا أقرب فرع لتجربة المقاس واختيار القطعة المناسبة.'}</p></div>
      {branches.length === 0 ? (
        <div className="contact-card-unconfigured">لا توجد فروع معروضة حاليًا. للاستفسار تواصل معنا عبر واتساب أو الهاتف من صفحة <a href="/contact">تواصل معنا</a>.</div>
      ) : (
        <div className="branches-grid">
          {branches.map((b) => {
            const img = image(b.image_url);
            const maps = https(b.maps_url);
            const wa = digits(b.whatsapp_number);
            const hours = b.opening_hours || {};
            const rows = [...DAYS.filter(([k]) => hours[k]).map(([k, label]) => [label, hours[k]] as [string, string]), ...Object.entries(hours).filter(([k]) => !DAYS.some(([d]) => d === k)).map(([k, v]) => [k, v] as [string, string])];
            return (
              <article className="branch-card" key={b.id}>
                {img && <img src={img} alt={`فرع ${b.name}`} loading="lazy" />}
                <div className="branch-card-body">
                  <h2>{b.name}</h2>
                  {b.address && <p><MapPin size={15} /> {b.address}</p>}
                  {b.phone && <p><Phone size={15} /> <a href={`tel:${b.phone}`} dir="ltr">{b.phone}</a></p>}
                  {rows.length > 0 && <div className="branch-hours"><b><Clock size={15} /> ساعات العمل</b>{rows.map(([d, h]) => <span key={d}><i>{d}</i><em dir="ltr">{h}</em></span>)}</div>}
                  <div className="branch-actions">
                    {maps && <a className="fashion-button dark" href={maps} target="_blank" rel="noopener noreferrer"><Navigation size={15} /> الاتجاهات</a>}
                    {wa && <a className="fashion-button" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} /> واتساب الفرع</a>}
                    {b.phone && <a className="fashion-button" href={`tel:${b.phone}`}><Phone size={15} /> اتصال</a>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
