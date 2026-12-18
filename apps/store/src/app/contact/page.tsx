import type { Metadata } from 'next';
import { Facebook, Instagram, Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { getServerStorefront } from '@/lib/store-api';
import { BranchCard } from '@/components/branch-card';
import { formatPhoneDisplay } from '@/lib/catalog';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { config } = await getServerStorefront();
  const brand = config.brand?.name || 'BIGGEST';
  return { title: config.seo?.pages?.contact?.title || 'تواصل معنا', description: config.seo?.pages?.contact?.description || `قنوات التواصل الرسمية وفروع ${brand} لملابس الرجال بمقاسات كبيرة.`, alternates: { canonical: '/contact' } };
}

export default async function ContactPage() {
  const { config, branches } = await getServerStorefront();
  const contact = config.contact || {};
  const whatsapp = (contact.whatsapp || '').replace(/\D/g, '');
  const contactMaps = typeof contact.mapsUrl === 'string' && /^https:\/\//i.test(contact.mapsUrl) ? contact.mapsUrl : '';
  const socials = [['Facebook', contact.facebookUrl], ['Instagram', contact.instagramUrl], ['TikTok', contact.tiktokUrl], ['YouTube', contact.youtubeUrl]].filter(([, url]) => typeof url === 'string' && /^https:\/\//i.test(url as string));
  return (
    <main className="content-page contact-page" dir="rtl">
      <div className="content-title"><span className="fashion-kicker">CONTACT {config.brand?.name || 'BIGGEST'}</span><h1>تواصل مع فريق <bdi>{config.brand?.name || 'BIGGEST'}</bdi></h1><p>للاستفسار عن منتج أو مقاس أو طلب سابق، استخدم قنوات التواصل الرسمية.</p></div>
      <div className="contact-card-grid">
        {contact.phone && <a href={`tel:${contact.phone}`}><Phone /><b>الهاتف</b><span dir="ltr">{formatPhoneDisplay(contact.phone)}</span><strong>اتصل الآن</strong></a>}
        {whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer"><MessageCircle /><b>واتساب</b><span>خدمة العملاء والاستفسارات</span><strong>ابدأ محادثة</strong></a>}
        {contact.email && <a href={`mailto:${contact.email}`}><Mail /><b>البريد الإلكتروني</b><span>{contact.email}</span><strong>إرسال رسالة</strong></a>}
        {contactMaps && <a href={contactMaps} target="_blank" rel="noopener noreferrer"><MapPin /><b>موقعنا</b><span>افتح الموقع على الخريطة</span><strong>الاتجاهات</strong></a>}
        {socials.map(([label, url]) => <a key={label as string} href={url as string} target="_blank" rel="noopener noreferrer">{label === 'Instagram' ? <Instagram /> : <Facebook />}<b>{label}</b><span>الحساب الرسمي لـ {config.brand?.name || 'BIGGEST'}</span><strong>زيارة الصفحة</strong></a>)}
      </div>
      {branches.length > 0 && (
        <section className="branch-contact-list">
          <div className="section-heading-pro"><div><span className="fashion-kicker">OUR LOCATIONS</span><h2>فروع {config.brand?.name || 'BIGGEST'}</h2><p>{config.branches?.intro || ''}</p></div></div>
          <div className="branches-grid">{branches.map(branch => <BranchCard key={branch.id} branch={branch} />)}</div>
        </section>
      )}
      {!contact.phone && !whatsapp && !contact.email && !socials.length && !branches.length && <div className="contact-card-unconfigured">لم تُضف الإدارة بيانات التواصل والفروع بعد. ستظهر المعلومات الرسمية هنا بعد تحديث إعدادات المتجر.</div>}
    </main>
  );
}
