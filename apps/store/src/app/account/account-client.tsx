'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { PackageCheck, Search } from 'lucide-react';
import { money, formatDateTime } from '@/lib/catalog';
import { EmptyState } from '@/components/empty-state';
import { getPublicApiBase } from '@/lib/store-env';
// Rendered per request so the CSP nonce from the middleware reaches its scripts; this page is cheap to render.
export const dynamic = 'force-dynamic';

type TrackedItem = { name: string; code: string; color: string; size: string; quantity: number; unitPriceMinor: number };
type OrderStatus = { orderNo: string; hold?: 'live'|'ended'|'none'; needsReReserve?: boolean; status: string; paymentStatus?: string; shippingStatus?: string; totalMinor: number; createdAt: string; reservedUntil?: string | null; items?: TrackedItem[] };
const labels: Record<string,string> = { pending:'في انتظار التأكيد', confirmed:'تم التأكيد', preparing:'قيد التجهيز', ready:'جاهز للشحن', shipped:'تم الشحن', delivered:'تم التسليم', fulfilled:'تم التسليم', cancelled:'ملغي', returned:'مرتجع' };

export default function AccountPage() {
  const [orderNo,setOrderNo]=useState(''); const [phone,setPhone]=useState(''); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [errorKind,setErrorKind]=useState<'input'|'notfound'|'unavailable'>('input'); const [result,setResult]=useState<OrderStatus|null>(null);
  async function track(event:FormEvent) {
    event.preventDefault(); setError(''); setResult(null);
    // The browser's own validation bubble speaks the browser's language, not ours: say it in Arabic.
    if (!orderNo.trim()) { setErrorKind('input'); setError('اكتب رقم الطلب.'); return; }
    if (!phone.trim()) { setErrorKind('input'); setError('اكتب رقم الموبايل المستخدم في الطلب.'); return; }
    if (phone.replace(/\D/g,'').length < 9) { setErrorKind('input'); setError('رقم الموبايل غير مكتمل.'); return; }
    setBusy(true);
    try {
      const api = getPublicApiBase();
      if (!api) { setErrorKind('unavailable'); setError('خدمة متابعة الطلب غير متاحة الآن. أعد المحاولة بعد قليل أو تواصل مع خدمة العملاء.'); return; }
      const response = await fetch(`${api}/v1/store/order-status`,{method:'POST',signal:AbortSignal.timeout(12000),headers:{'content-type':'application/json'},body:JSON.stringify({orderNo:orderNo.trim(),phone:phone.trim()})});
      const data = await response.json().catch(()=>({}));
      if (!response.ok || typeof data.orderNo !== 'string') {
        // The tracker answers a mistyped order number or phone with 200 and ok:false, so the browser logs no error for a
        // person typing; the older status codes stay handled for a client that has not reloaded yet.
        if (data.error === 'ORDER_NOT_FOUND' || response.status === 404) { setErrorKind('notfound');setError('راجع رقم الطلب ورقم الموبايل المسجل وقت الشراء.'); }
        // The checkout already names the rule for a phone number; the tracker said "check both fields" and left the
        // customer guessing which one it meant.
        else if (data.error === 'INVALID_PHONE') { setErrorKind('input');setError('اكتب رقم موبايل مصري صحيح: 11 رقمًا يبدأ بـ 010 أو 011 أو 012 أو 015.'); }
        else if (data.error === 'INVALID_TRACKING_REQUEST' || response.status === 400) { setErrorKind('input');setError('اكتب رقم الطلب كما وصل في رسالة التأكيد، ورقم الموبايل الذي اشتريت به.'); }
        else {
          setErrorKind('unavailable');
          if (response.status !== 429) console.error('[order status] unexpected response',{status:response.status,code:data.error});
          setError(response.status === 429 ? 'محاولات كثيرة. استنى دقيقة ثم أعد المحاولة.' : 'خدمة متابعة الطلب غير متاحة الآن. أعد المحاولة بعد قليل أو تواصل مع خدمة العملاء.');
        }
        return;
      }
      setResult({ orderNo:data.orderNo, status:data.status, paymentStatus:data.paymentStatus, shippingStatus:data.shippingStatus, totalMinor:Number(data.totalMinor), createdAt:data.createdAt, reservedUntil:data.reservedUntil, hold:data.hold, needsReReserve:data.needsReReserve===true, items:Array.isArray(data.items) ? data.items : [] });
    } catch (reason) { console.error('[order status] request failed',reason);setErrorKind('unavailable');setError('تعذر الاتصال بخدمة متابعة الطلب. تحقق من الإنترنت وأعد المحاولة.'); }
    finally { setBusy(false); }
  }
  return <main className="content-page account-page" dir="rtl"><div className="content-title"><span className="fashion-kicker">ORDER CARE</span><h1>متابعة طلبك</h1><p>يمكنك متابعة حالة الطلب باستخدام رقم الطلب ورقم الموبايل المسجل عند الشراء.</p></div><div className="account-track-card"><div className="account-track-intro"><PackageCheck size={32}/><h2>أين وصل طلبك؟</h2><p>لن تحتاج إلى إنشاء حساب. استخدم بيانات الطلب التي وصلتك بعد إتمام الشراء.</p></div><form onSubmit={track} noValidate><label>رقم الطلب<input required value={orderNo} onChange={e=>setOrderNo(e.target.value)} placeholder="WEB-261211-XXXXXX"/></label><label>رقم الموبايل<input required inputMode="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="رقم الهاتف المستخدم في الطلب"/></label><button className="fashion-button dark" disabled={busy} aria-busy={busy ? 'true' : undefined}>{busy?'جارٍ البحث…':'متابعة الطلب'} <Search size={16}/></button></form>
    {error && <EmptyState title={errorKind==='input'?'راجع البيانات':errorKind==='notfound'?'لم نجد هذا الطلب':'تعذر التحقق من الطلب'} description={error} action={<Link href="/contact" className="fashion-button dark">تواصل مع خدمة العملاء</Link>} />}
    {result && <div className="order-track-result"><small>رقم الطلب · {result.orderNo}</small><b>{labels[result.status]||'الحالة غير متاحة'}</b><span>الإجمالي: {money(result.totalMinor)}</span><span>تاريخ الطلب: {formatDateTime(result.createdAt)}</span>
      {result.needsReReserve && <div className="catalog-notice" role="status" data-testid="hold-ended"><b>انتهى حجز هذه القطع.</b> القطع رجعت للبيع في المتجر قبل أن يؤكد فريقنا طلبك، ولسنا نضمن توفرها الآن. فريقنا سيراجع الطلب ويعيد حجز القطع أو يتواصل معك لتأكيد البديل قبل الشحن — لا تحتاج إلى إعادة الطلب.</div>}
      {result.items && result.items.length > 0 && <ul className="order-track-items">{result.items.map((item,index) => <li key={`${item.code}-${item.size}-${index}`}><span><b>{item.name}</b><small><span>{item.color}</span> · <span>{item.size}</span> · <span>{item.code}</span></small></span><span className="order-track-qty">×{item.quantity}</span><strong>{money(item.unitPriceMinor * item.quantity)}</strong></li>)}</ul>}
    </div>}</div><p className="account-help">تحتاج إلى مساعدة؟ <Link href="/contact">تواصل مع خدمة العملاء</Link>.</p></main>;
}
