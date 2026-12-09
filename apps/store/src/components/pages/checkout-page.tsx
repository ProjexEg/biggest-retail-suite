'use client';
import Link from 'next/link';
import { FormEvent, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import { money } from '@/lib/catalog';
import { useStore } from '@/components/store-provider';
import { useCatalog } from '@/lib/use-catalog';

type Customer = { name: string; phone: string; governorate: string; address: string };
export function CheckoutPage() {
  const { cart, cartTotal, clearCart, hydrated } = useStore();
  const { products, live, loading } = useCatalog();
  const [customer, setCustomer] = useState<Customer>({ name:'', phone:'', governorate:'', address:'' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<{ orderNo:string; totalMinor:number; whatsappUrl?:string } | null>(null);
  const latestItems = useMemo(() => cart.map(line => {
    const product = products.find(p => p.id === line.product.id);
    const variant = product?.variants.find(v => v.id === line.variant.id);
    return { variantId: variant?.id || '', quantity: line.quantity, available: variant?.available, name: product?.name || line.product.name, image: product?.images[0] || line.product.images[0], price: variant?.priceMinor ?? product?.priceMinor ?? line.variant.priceMinor ?? line.product.priceMinor };
  }), [cart, products]);
  const subtotal = latestItems.reduce((sum, line) => sum + line.price * line.quantity, 0);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!customer.name.trim() || customer.phone.replace(/\D/g,'').length < 10 || !customer.address.trim()) { setError('أكمل الاسم ورقم الموبايل والعنوان بالتفصيل.'); return; }
    if (!live) { setError('الكتالوج غير متصل. لن نرسل طلبًا تجريبيًا أو نحفظه على أنه طلب حقيقي.'); return; }
    if (!latestItems.length || latestItems.some(line => !line.variantId || (line.available !== undefined && line.quantity > line.available))) { setError('تغير توفر أحد المقاسات. ارجعي إلى الحقيبة وراجع الكميات.'); return; }
    const api = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/,'');
    if (!api) { setError('رابط API غير مضبوط في ملف apps/store/.env.local.'); return; }
    setBusy(true);
    try {
      const response = await fetch(`${api}/v1/store/orders`, { method:'POST', headers:{'content-type':'application/json','Idempotency-Key':crypto.randomUUID()}, body:JSON.stringify({ customer, items:latestItems.map(x=>({variantId:x.variantId,quantity:x.quantity})), source:new URLSearchParams(location.search).get('utm_source') || 'direct', campaign:new URLSearchParams(location.search).get('utm_campaign') || undefined }) });
      const result = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(result.message || result.error || `تعذر تسجيل الطلب (${response.status}).`);
      const confirmed = { orderNo:String(result.orderNo), totalMinor:Number(result.totalMinor), whatsappUrl:result.whatsappUrl };
      setOrder(confirmed); clearCart();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'حدث خطأ أثناء إرسال الطلب.'); }
    finally { setBusy(false); }
  }
  if (!hydrated || loading) return <main className="content-page"><div className="content-loading">جارٍ تجهيز صفحة إتمام الطلب…</div></main>;
  if (order) return <main className="content-page checkout-success" dir="rtl"><div className="success-mark"><CheckCircle2 size={44}/></div><span className="fashion-kicker">ORDER RECEIVED</span><h1>تم استلام طلبك بنجاح</h1><p>طلبك الآن في انتظار مراجعة وتأكيد فريق BIGGEST. إرسال الطلب لا يعني تحصيل أي مبلغ.</p><div className="success-order-number"><small>رقم الطلب</small><b>{order.orderNo}</b><small>الإجمالي: {money(order.totalMinor)}</small></div><div className="success-actions">{order.whatsappUrl && <a href={order.whatsappUrl} target="_blank" rel="noopener noreferrer" className="fashion-button dark">تأكيد التفاصيل عبر واتساب <ArrowLeft size={16}/></a>}<Link href="/account" className="fashion-button outline">متابعة الطلب <ArrowLeft size={16}/></Link><Link href="/shop" className="fashion-button outline">العودة للتسوق</Link></div></main>;
  if (!cart.length) return <main className="content-page cart-empty-large" dir="rtl"><h1>لا توجد منتجات لإتمام الطلب</h1><p>أضف المنتجات إلى الحقيبة أولًا.</p><Link href="/shop" className="fashion-button dark">ابدئي التسوق <ArrowLeft size={16}/></Link></main>;
  return <main className="content-page checkout-page" dir="rtl"><div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><Link href="/cart">حقيبة التسوق</Link><span>/</span><span>إتمام الطلب</span></div><div className="content-title"><span className="fashion-kicker">SECURE CHECKOUT</span><h1>بيانات التوصيل</h1><p>أدخل بيانات صحيحة حتى يتمكن الفريق من تأكيد طلبك.</p></div><div className="checkout-layout"><form className="checkout-form" onSubmit={submit}><h2>معلومات العميل</h2><label>الاسم بالكامل<input required minLength={2} maxLength={100} value={customer.name} onChange={e=>setCustomer({...customer,name:e.target.value})} placeholder="الاسم كما يظهر في الاستلام"/></label><label>رقم الموبايل<input required inputMode="tel" autoComplete="tel" value={customer.phone} onChange={e=>setCustomer({...customer,phone:e.target.value})} placeholder="01xxxxxxxxx"/></label><label>المحافظة<input required value={customer.governorate} onChange={e=>setCustomer({...customer,governorate:e.target.value})} placeholder="المحافظة"/></label><label>العنوان بالتفصيل<textarea required minLength={5} value={customer.address} onChange={e=>setCustomer({...customer,address:e.target.value})} placeholder="المنطقة، الشارع، رقم العقار، علامة مميزة"/></label><div className="checkout-note"><ShieldCheck size={18}/><span>لا نطلب بيانات بطاقة بنكية. طريقة الدفع والتوصيل يتم تأكيدها معك بعد استلام الطلب.</span></div>{!live && <div className="catalog-notice">تعذر الاتصال بالكتالوج والمخزون؛ تأكيد الطلب متوقف مؤقتًا ولن يتم تسجيل طلب غير حقيقي.</div>}{error && <div className="inline-error">{error}</div>}<button className="fashion-button dark checkout-submit" disabled={busy || !live}>{busy?'جارٍ إرسال الطلب…':'تأكيد الطلب' } <ArrowLeft size={16}/></button></form><aside className="checkout-summary"><h2>ملخص طلبك</h2>{latestItems.map(item=><div className="checkout-item" key={item.variantId || item.name}><img src={item.image} alt=""/><span><b>{item.name}</b><small>الكمية: {item.quantity}</small></span><strong>{money(item.price*item.quantity)}</strong></div>)}<div className="checkout-sum-line"><span>قيمة المنتجات</span><b>{money(subtotal)}</b></div><div className="checkout-sum-line"><span>الشحن</span><small>يتم تحديده عند التأكيد</small></div><hr/><div className="checkout-sum-total"><span>الإجمالي قبل الشحن</span><b>{money(subtotal)}</b></div></aside></div></main>;
}
