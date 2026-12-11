import { Clock, MapPin, MessageCircle, Navigation, Phone } from 'lucide-react';
import type { StoreBranch } from '@/lib/storefront';

const DAYS: [string, string][] = [['saturday', 'السبت'], ['sunday', 'الأحد'], ['monday', 'الاثنين'], ['tuesday', 'الثلاثاء'], ['wednesday', 'الأربعاء'], ['thursday', 'الخميس'], ['friday', 'الجمعة']];

const https = (value?: string) => { try { const url = new URL(value || ''); return url.protocol === 'https:' ? url.toString() : ''; } catch { return ''; } };
const image = (value?: string) => https(value) || (value && value.startsWith('/') && !value.startsWith('//') ? value : '');
const digits = (value?: string) => String(value || '').replace(/\D/g, '');

/** Ordered, labelled opening-hours rows for one branch (unknown day keys are kept after the known ones). */
export function branchHoursRows(hours: Record<string, string> | undefined): [string, string][] {
  if (!hours) return [];
  return [
    ...DAYS.filter(([key]) => hours[key]).map(([key, label]) => [label, hours[key]] as [string, string]),
    ...Object.entries(hours).filter(([key]) => !DAYS.some(([day]) => day === key)).map(([key, value]) => [key, value] as [string, string]),
  ];
}

/** One branch, exactly as the /branches page renders it. Used by /branches and /contact. */
export function BranchCard({ branch }: { branch: StoreBranch }) {
  const img = image(branch.image_url);
  const maps = https(branch.maps_url);
  const whatsapp = digits(branch.whatsapp_number);
  const rows = branchHoursRows(branch.opening_hours);
  return (
    <article className="branch-card">
      {img && <img src={img} alt={`فرع ${branch.name}`} loading="lazy" />}
      <div className="branch-card-body">
        <h2>{branch.name}</h2>
        {branch.address && <p><MapPin size={15} /> {branch.address}</p>}
        {branch.phone && <p><Phone size={15} /> <a href={`tel:${branch.phone}`} dir="ltr">{branch.phone}</a></p>}
        {rows.length > 0 && <div className="branch-hours"><b><Clock size={15} /> ساعات العمل</b>{rows.map(([day, hours]) => <span key={day}><i>{day}</i><em dir="ltr">{hours}</em></span>)}</div>}
        <div className="branch-actions">
          {maps && <a className="fashion-button dark" href={maps} target="_blank" rel="noopener noreferrer"><Navigation size={15} /> الاتجاهات</a>}
          {whatsapp && <a className="fashion-button" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} /> واتساب الفرع</a>}
          {branch.phone && <a className="fashion-button" href={`tel:${branch.phone}`}><Phone size={15} /> اتصال</a>}
        </div>
      </div>
    </article>
  );
}
