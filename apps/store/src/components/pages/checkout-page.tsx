'use client';
import { customerOrderError } from '@/lib/customer-errors';
import Link from 'next/link';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { CartLine, Product } from '@/lib/catalog';
import { money, normalizeProducts } from '@/lib/catalog';
import { getPublicApiBase } from '@/lib/store-env';
import { useStore } from '@/components/store-provider';
import { useCatalog } from '@/lib/use-catalog';
import { useStorefront } from '@/lib/use-storefront';
import { EGYPT_GOVERNORATES } from '@/lib/governorates';

type Customer = { name: string; phone: string; governorate: string; address: string };
/** Egyptian mobiles are 11 digits starting 010 / 011 / 012 / 015. Accept +20 and bare 1xxxxxxxxx forms too. */
function egyptianMobile(raw: string) {
  const digits = raw.replace(/\D/g, '');
  const local = digits.startsWith('0020') ? digits.slice(4) : digits.startsWith('20') ? digits.slice(2) : digits;
  return /^1[0125]\d{8}$/.test(local) ? `0${local}` : local;
}

export function CheckoutPage({ initialCart = [] }: { initialCart?: CartLine[] }) {
  const { cart: liveCart, clearCart, hydrated } = useStore();
  // Before hydration the provider has no bag; the cookie copy keeps the summary identical to what it becomes.
  const cart = hydrated ? liveCart : initialCart;
  const { products, live, loading } = useCatalog();
  const { config: storeConfig } = useStorefront();
  const [customer, setCustomer] = useState<Customer>({ name:'', phone:'', governorate:'', address:'' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Customer, string>>>({});
  const [order, setOrder] = useState<{ orderNo:string; totalMinor:number; whatsappUrl?:string } | null>(null);
  // A price that changed between the moment this page showed it and the moment the customer pressed confirm. The order
  // is never written at a price the customer has not seen: the first press only reports the change.
  const [priceChange, setPriceChange] = useState<null | {items:{label:string;oldPrice:number;newPrice:number;variantId?:string}[];missing:string[];newTotal:number}>(null);
  const inFlight = useRef(false);
  const idempotencyKey = useRef('');
  // Prices the customer explicitly accepted after a change; only these are sent on the second press.
  const acceptedPrices = useRef<Record<string, number>>({});
  // The catalogue this page is handed is ONE PAGE of the shop - the API answers 60 of 119 products at its default size -
  // so a bag holding a product from another page found no variant, the summary said «جارٍ التحقق…» for ever and the
  // confirm button answered the same words and wrote nothing. Nobody could buy anything that was not on the first page.
  // Every line whose product is missing is now asked for by its own code (?q=<code> answers that one product) and the
  // answer is kept beside the page we were given.
  const [extraProducts, setExtraProducts] = useState<Product[]>([]);
  const [lookupDone, setLookupDone] = useState(false);
  const missingCodes = useMemo(() => Array.from(new Set(
    cart.map(line => line.product.code).filter(code => Boolean(code) && !products.some(product => product.code === code))
  )).sort(), [cart, products]);
  const missingKey = missingCodes.join(',');
  useEffect(() => {
    if (!missingKey) { setExtraProducts([]); setLookupDone(true); return; }
    const base = getPublicApiBase();
    if (!base) { setLookupDone(true); return; }
    setLookupDone(false);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    void Promise.all(missingKey.split(',').map(code => fetch(`${base}/v1/store/catalog?q=${encodeURIComponent(code)}`, { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(response => response.json().catch(() => ({})))
      .then(body => normalizeProducts(Array.isArray(body.products) ? body.products : []))
      .catch(() => [])))
      .then(lists => setExtraProducts(lists.flat()))
      .finally(() => { clearTimeout(timeout); setLookupDone(true); });
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [missingKey]);
  const catalogue = useMemo(() => [...products, ...extraProducts], [products, extraProducts]);
  const unresolved = missingCodes.filter(code => !catalogue.some(product => product.code === code));
  const latestItems = useMemo(() => cart.map(line => {
    const product = catalogue.find(p => p.id === line.product.id) || catalogue.find(p => p.code === line.product.code);
    const variant = product?.variants.find(v => v.id === line.variant.id);
    return { variantId: variant?.id || '', quantity: line.quantity, available: variant?.available, name: product?.name || line.product.name, code: product?.code || line.product.code, color: variant?.color || line.variant.color, size: variant?.size || line.variant.size, image: product?.images[0] || line.product.images[0], price: variant?.priceMinor ?? product?.priceMinor ?? line.variant.priceMinor ?? line.product.priceMinor };
  }), [cart, catalogue]);
  const subtotal = latestItems.reduce((sum, line) => sum + line.price * line.quantity, 0);
  // The cart cookie is written by the browser and carries its own prices, so a number taken from it before the
  // catalogue answers is a number the shop has not confirmed. Until every line has been matched to a live variant,
  // the summary says it is checking instead of printing a total the customer could hold us to.
  const pricesChecked = live && !loading && latestItems.every(line => Boolean(line.variantId));
  const itemsSignature = latestItems.map(line => `${line.variantId}:${line.quantity}`).join('|');
  // One key per attempt: a retry after a lost response returns the same order instead of creating a second one.
  useEffect(() => { idempotencyKey.current = ''; }, [itemsSignature]);
  function editField(field: keyof Customer, value: string) {
    setCustomer(previous => ({ ...previous, [field]: value }));
    setFieldErrors(previous => previous[field] ? { ...previous, [field]: undefined } : previous);
  }
  async function submit(event?: FormEvent) {
    event?.preventDefault(); setError('');
    if (inFlight.current) return;
    const problems: Partial<Record<keyof Customer, string>> = {};
    if (customer.name.trim().length < 2) problems.name = 'اكتب الاسم بالكامل (حرفين على الأقل).';
    const digits = customer.phone.replace(/\D/g, '');
    if (!digits) problems.phone = 'اكتب رقم الموبايل.';
    else if (!/^01[0125]\d{8}$/.test(egyptianMobile(digits))) problems.phone = 'اكتب رقم موبايل مصري صحيح: 11 رقمًا يبدأ بـ 010 أو 011 أو 012 أو 015.';
    if (!customer.governorate.trim()) problems.governorate = 'اختر المحافظة من القائمة.';
    if (customer.address.trim().length < 5) problems.address = 'اكتب العنوان بالتفصيل (5 أحرف على الأقل).';
    setFieldErrors(problems);
    if (Object.keys(problems).length) { setError(''); return; }
    if (!live) { setError('تعذر التحقق من المخزون حاليًا. أعد تحميل الصفحة قبل تأكيد الطلب.'); return; }
    // A line has no variant id while the catalogue is still on its way; that is a wait, not a size that has gone.
    if (loading || !latestItems.every(line => line.variantId)) {
      setError(lookupDone && unresolved.length
        ? `القطعة ${unresolved.join(' و ')} لم تعد معروضة. أزلها من الحقيبة ثم أكمل الطلب.`
        : 'جارٍ التحقق من المقاسات والأسعار، لحظة…');
      return;
    }
    const unavailable = latestItems.filter(line => !line.variantId || (line.available !== undefined && line.quantity > line.available));
    if (!latestItems.length || unavailable.length) {
      setError(unavailable.length
        ? `مقاس ${unavailable.map(line => `${line.size} ${line.color}`.trim()).join(' و ')} لم يعد متاحًا بالكمية المطلوبة. ارجع إلى الحقيبة وراجع الكميات.`
        : 'الحقيبة فارغة. أضف قطعة قبل إتمام الطلب.');
      return;
    }
    const api = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/,'');
    if (!api) { setError('إرسال الطلب غير متاح حاليًا. تواصل مع خدمة العملاء.'); return; }

    setBusy(true); inFlight.current = true;
    if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    try {
      const response = await fetch(`${api}/v1/store/orders`, { method:'POST', signal:AbortSignal.timeout(20000), headers:{'content-type':'application/json','Idempotency-Key':idempotencyKey.current}, body:JSON.stringify({ customer:{ ...customer, phone: egyptianMobile(customer.phone.replace(/\D/g,'')) }, items:latestItems.map(x=>({variantId:x.variantId,quantity:x.quantity,priceMinor:acceptedPrices.current[x.variantId] ?? x.price})), source:new URLSearchParams(location.search).get('utm_source') || 'direct', campaign:new URLSearchParams(location.search).get('utm_campaign') || undefined }) });
      const result = await response.json().catch(()=>({}));
      if (response.status === 409 && result.error === 'PRICE_CHANGED') {
        // The server refused because a price changed since this page showed it. Nothing was written. Show every changed
        // line with its old and new price, and let the customer confirm the new total with one more press.
        const changes = Array.isArray(result.changes) ? result.changes : [];
        const items = changes.map((change: any) => ({label: `${change.size || ''} ${change.color || ''}`.trim(), oldPrice: Number(change.oldMinor), newPrice: Number(change.newMinor), variantId: String(change.variantId)}));
        const newTotal = latestItems.reduce((sum, line) => { const change = items.find((item: any) => item.variantId === line.variantId); return sum + (change ? change.newPrice : line.price) * line.quantity; }, 0);
        setPriceChange({items, missing: [], newTotal});
        idempotencyKey.current = '';
        return;
      }
      if (!response.ok || typeof result.orderNo !== 'string' || !result.orderNo) {
        if (response.status >= 500 || !result.error) console.error('[checkout] unexpected response',{status:response.status,code:result.error,requestId:response.headers.get('X-Request-Id')});
        setError(customerOrderError(result.error));return;
      }
      const confirmed = { orderNo:String(result.orderNo), totalMinor:Number(result.totalMinor), whatsappUrl:result.whatsappUrl };
      setOrder(confirmed); idempotencyKey.current = ''; clearCart();
    } catch (reason) { console.error('[checkout] request failed',reason);setError(customerOrderError(null)); }
    finally { setBusy(false); inFlight.current = false; }
  }
  if (order) return <main className="content-page checkout-success" dir="rtl"><div className="success-mark"><CheckCircle2 size={44}/></div><span className="fashion-kicker">ORDER RECEIVED</span><h1>تم استلام طلبك بنجاح</h1><p>طلبك الآن في انتظار مراجعة وتأكيد فريق BIGGEST. إرسال الطلب لا يعني تحصيل أي مبلغ.</p><div className="success-order-number"><small>رقم الطلب</small><b>{order.orderNo}</b><small>الإجمالي: {money(order.totalMinor)}</small></div><div className="success-actions">{order.whatsappUrl && <a href={order.whatsappUrl} target="_blank" rel="noopener noreferrer" className="fashion-button dark">تأكيد التفاصيل عبر واتساب <ArrowLeft size={16}/></a>}<Link href="/account" className="fashion-button outline">متابعة الطلب <ArrowLeft size={16}/></Link><Link href="/shop" className="fashion-button outline">العودة للتسوق</Link></div></main>;
  if (hydrated && !cart.length) return <main className="content-page checkout-page" dir="rtl"><div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><Link href="/cart">حقيبة التسوق</Link><span>/</span><span>إتمام الطلب</span></div><div className="content-title"><span className="fashion-kicker">SECURE CHECKOUT</span><h1>إتمام الطلب</h1><p>أضف القطع إلى الحقيبة ثم أكمل بيانات التوصيل.</p></div><div className="cart-empty-large"><h2>لا توجد منتجات لإتمام الطلب</h2><p>أضف المنتجات إلى الحقيبة أولًا.</p><Link href="/shop" className="fashion-button dark">ابدأ التسوق <ArrowLeft size={16}/></Link></div></main>;
  return <main className="content-page checkout-page" dir="rtl"><div className="catalog-breadcrumb"><Link href="/">الرئيسية</Link><span>/</span><Link href="/cart">حقيبة التسوق</Link><span>/</span><span>إتمام الطلب</span></div><div className="content-title"><span className="fashion-kicker">SECURE CHECKOUT</span><h1>بيانات التوصيل</h1><p>أدخل بيانات صحيحة حتى يتمكن الفريق من تأكيد طلبك.</p></div><div className="checkout-layout"><form className="checkout-form" noValidate onSubmit={submit}><h2>معلومات العميل</h2><label>الاسم بالكامل<input value={customer.name} maxLength={100} aria-invalid={Boolean(fieldErrors.name)} onChange={e=>editField('name',e.target.value)} placeholder="الاسم كما يظهر في الاستلام"/>{fieldErrors.name && <small className="field-error" role="alert">{fieldErrors.name}</small>}</label><label>رقم الموبايل<input inputMode="tel" autoComplete="tel" value={customer.phone} aria-invalid={Boolean(fieldErrors.phone)} onChange={e=>editField('phone',e.target.value)} placeholder="01xxxxxxxxx"/>{fieldErrors.phone && <small className="field-error" role="alert">{fieldErrors.phone}</small>}</label><label>المحافظة<select value={customer.governorate} aria-invalid={Boolean(fieldErrors.governorate)} onChange={e=>editField('governorate',e.target.value)}><option value="">اختر المحافظة</option>{EGYPT_GOVERNORATES.map(governorate => <option key={governorate} value={governorate}>{governorate}</option>)}</select>{fieldErrors.governorate && <small className="field-error" role="alert">{fieldErrors.governorate}</small>}</label><label>العنوان بالتفصيل<textarea value={customer.address} aria-invalid={Boolean(fieldErrors.address)} onChange={e=>editField('address',e.target.value)} placeholder="المنطقة، الشارع، رقم العقار، علامة مميزة"/>{fieldErrors.address && <small className="field-error" role="alert">{fieldErrors.address}</small>}</label><div className="checkout-note"><ShieldCheck size={18}/><span>{storeConfig.policies?.checkoutNote || 'لا نطلب بيانات بطاقة بنكية. الإجمالي هنا قيمة المنتجات فقط، ومصاريف الشحن يتم تحديدها وإبلاغك بها قبل الشحن.'}</span></div>{lookupDone && unresolved.length>0 && <div className="catalog-notice" role="alert">القطعة {unresolved.join(' و ')} لم تعد معروضة. أزلها من الحقيبة ثم أكمل الطلب.</div>}{!live && <div className="catalog-notice">تعذر التحقق من المخزون. حدّث الصفحة لتجربة التأكيد مرة أخرى.</div>}{error && <div className="inline-error" role="alert">{error}</div>}{priceChange && <div className="inline-error" role="alert" data-testid="price-change">{priceChange.items.map(change => <div key={change.label}><b>{change.label}</b> — كان {money(change.oldPrice)} وأصبح {money(change.newPrice)}.</div>)}{priceChange.missing.map(label => <div key={label}><b>{label}</b> — لم يعد معروضًا الآن.</div>)}{priceChange.items.length>0 && <div>الإجمالي الجديد قبل الشحن: {money(priceChange.newTotal)}</div>}{priceChange.missing.length>0 && <div>أزل القطع التي لم تعد معروضة من الحقيبة ثم أعد المحاولة.</div>}{priceChange.items.length>0 && !priceChange.missing.length && <button type="button" className="fashion-button dark" onClick={()=>{priceChange?.items.forEach((item: any)=>{if(item.variantId)acceptedPrices.current[item.variantId]=item.newPrice}); void submit()}} disabled={busy}>تأكيد الطلب بالسعر الجديد</button>}</div>}<button className="fashion-button dark checkout-submit" disabled={busy || !live || loading} aria-busy={busy ? 'true' : undefined}>{busy?'جارٍ إرسال الطلب…':'تأكيد الطلب' } <ArrowLeft size={16}/></button></form><aside className="checkout-summary"><h2>ملخص طلبك</h2>{latestItems.map(item=><div className="checkout-item" key={item.variantId || item.name}><img src={item.image} alt=""/><span><b>{item.name}</b><small>{item.color} · {item.size} · {item.code}</small><small>الكمية: {item.quantity}</small></span><strong>{pricesChecked ? money(item.price*item.quantity) : 'جارٍ التحقق…'}</strong></div>)}<div className="checkout-sum-line"><span>قيمة المنتجات</span><b>{pricesChecked ? money(subtotal) : 'جارٍ التحقق…'}</b></div><div className="checkout-sum-line"><span>الشحن</span><small>{storeConfig.policies?.shippingLine || 'يتم تحديده وإبلاغك به قبل الشحن'}</small></div><hr/><div className="checkout-sum-total"><span>الإجمالي قبل الشحن</span><b>{pricesChecked ? money(subtotal) : 'جارٍ التحقق…'}</b></div></aside></div></main>;
}
