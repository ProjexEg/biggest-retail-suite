'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {BusyButton} from './busy-button';
import { AlertTriangle, MessageCircle, RefreshCw, X, ArrowRight } from 'lucide-react';
import PrintAction from './print-action';
import ServerTable, { Col, FilterDef } from './data-table';
import { fmtMoney, fmtDateTime } from '@/lib/format';
import { customerPhoneFor, maskCustomerPhone, seesCustomerPhone } from '@/lib/customer-privacy';
import { readBack, MISSING_ROW, UNCONFIRMED } from '@/lib/read-back';

const money = (minor: unknown) => fmtMoney(minor);
const when = (v: unknown) => fmtDateTime(v);
/** A hold now belongs to the order until it is cancelled or delivered, so a missing or unreadable expiry means held. */
const heldNow = (expiresAt: unknown) => { if (!expiresAt) return true; const t = new Date(String(expiresAt)).getTime(); return Number.isNaN(t) || t > Date.now(); };
const hoursSince = (v: unknown) => { const t = new Date(String(v || '')).getTime(); return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((Date.now() - t) / 3_600_000)); };

export const ORDER_STATUS: Record<string, string> = { pending: 'جديد — بانتظار التأكيد', confirmed: 'مؤكد', preparing: 'قيد التجهيز', shipped: 'تم الشحن', fulfilled: 'تم التسليم', cancelled: 'ملغي', returned: 'مرتجع' };
export const PAYMENT_STATUS: Record<string, string> = { unpaid: 'غير مدفوع', awaiting_verification: 'بانتظار التحقق', paid: 'مدفوع (تم التحقق)', failed: 'فشل الدفع', refunded: 'تم الاسترداد' };
export const SHIPPING_STATUS: Record<string, string> = { not_shipped: 'لم يُشحن', preparing: 'قيد التجهيز', shipped: 'في الطريق', delivered: 'تم التسليم', returned: 'مرتجع' };
/** Where the order came from, in Arabic: printed paper carries no Latin source value. */
const SOURCE_LABEL: Record<string, string> = {
  website: 'المتجر الإلكتروني', store: 'المتجر الإلكتروني', web: 'المتجر الإلكتروني',
  whatsapp: 'واتساب', whatsapp_business: 'واتساب', instagram: 'إنستجرام', facebook: 'فيسبوك',
  messenger: 'ماسنجر', tiktok: 'تيك توك', snapchat: 'سناب شات', google: 'جوجل', youtube: 'يوتيوب',
  telegram: 'تليجرام', branch: 'الفرع', shop: 'الفرع', pos: 'الفرع', office: 'المكتب', console: 'المكتب',
  phone: 'تليفون', call: 'تليفون', direct: 'مباشر',
};
const sourceText = (value: unknown) => {
  const text = String(value ?? '').trim();
  if (!text) return 'مباشر';
  if (/[\u0600-\u06FF]/.test(text)) return text;
  return SOURCE_LABEL[text.toLowerCase()] || 'مصدر آخر';
};
const PAY_METHODS: Record<string, string> = { cash_on_delivery: 'الدفع عند الاستلام', cash: 'الدفع عند الاستلام', instapay: 'إنستاباي', vodafone_cash: 'فودافون كاش', bank_transfer: 'تحويل بنكي', other: 'أخرى' };
/** The method as the customer should read it. An order with no method at all is the store's default, cash on delivery;
 *  a method the console does not know yet is named as it is stored, because telling the customer «الدفع عند الاستلام»
 *  about an InstaPay order they already paid is worse than an English word. */
const payLabel = (method: unknown) => PAY_METHODS[String(method || '')] || (method ? String(method) : PAY_METHODS.cash_on_delivery);

const NEXT_STATUS: Record<string, string[]> = { pending: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'], preparing: ['shipped', 'cancelled'], shipped: ['fulfilled'], fulfilled: [], cancelled: [] };
const NEXT_PAYMENT: Record<string, string[]> = { unpaid: ['awaiting_verification', 'paid', 'failed'], awaiting_verification: ['paid', 'failed', 'unpaid'], failed: ['unpaid', 'awaiting_verification'], paid: ['refunded'], refunded: [] };
// The hold exists from the moment the order is placed, and confirming only extends it, so the button promises the
// confirmation it actually performs instead of a reservation that already happened.
const ACTION_LABEL: Record<string, string> = { confirmed: 'تأكيد الطلب', preparing: 'بدء التجهيز', shipped: 'تم الشحن', fulfilled: 'تم التسليم (خصم المخزون)', cancelled: 'إلغاء الطلب' };

const tone = (kind: 'status' | 'payment', v: string) => {
  if (kind === 'status') return v === 'fulfilled' ? 'green' : v === 'cancelled' ? 'red' : v === 'pending' ? 'amber' : 'grey';
  return v === 'paid' ? 'green' : v === 'failed' ? 'red' : v === 'awaiting_verification' ? 'amber' : 'grey';
};
const Badge = ({ kind, value, labels }: { kind: 'status' | 'payment'; value: string; labels: Record<string, string> }) => <span className={`state ${tone(kind, value)}`}>{labels[value] || value}</span>;

const errorText = (message: string) => {
  const m = message || '';
  const map: [string, string][] = [
    ['REFUND_PAYMENT_FIRST', 'الطلب مدفوع: سجّل الاسترداد أولًا ثم ألغِ الطلب.'], ['PAYMENT_EVIDENCE_REQUIRED', 'أدخل مرجع التحويل أو ملاحظة التحقق (٣ أحرف على الأقل).'],
    ['INVALID_PAYMENT_TRANSITION', 'لا يمكن الانتقال لهذه الحالة من الحالة الحالية.'], ['ORDER_CANCELLED', 'الطلب ملغي.'], ['INVALID_ORDER_TRANSITION', 'الانتقال غير مسموح من حالة الطلب الحالية.'],
    ['FORBIDDEN', 'ليست لديك صلاحية لهذا الإجراء.'], ['ORDER_RESERVATION_EXPIRED', 'انتهى حجز المخزون لهذا الطلب. استخدم «إعادة حجز المخزون».'],
    ['NOTE_REQUIRED', 'اكتب ملاحظة قصيرة.'], ['REFUND_REQUIRED', 'سجّل استرداد الدفع أولًا ثم سجّل المرتجع.'], ['NO_RESERVATION_TO_RETURN', 'لا يوجد حجز مخزون لهذا الطلب.'],
  ];
  const hit = map.find(([k]) => m.includes(k));
  if (m.includes('ORDER_LINES_UNAVAILABLE')) return 'بعض الكميات لم تعد متوفرة. حدّث الطلب ثم اتفق مع العميل على بديل أو إلغاء الطلب.';
  if (hit) return hit[1];
  console.error('[admin] order action failed',m);
  // The refusal the database actually sent, not only a sentence that hides it: twelve attempts that all failed looked
  // identical because the reason was never on screen.
  return `تعذر تنفيذ الإجراء. رد النظام: ${m || 'بلا رسالة'}. حدّث تفاصيل الطلب وراجع حالته قبل التكرار.`;
};

/** An Egyptian local number (01…) becomes 201…; anything already international is left alone. */
const waNumber = (phone: unknown) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20')) return digits;
  if (digits.startsWith('0')) return `20${digits.slice(1)}`;
  return digits;
};
/** What the customer is told about where the order stands, so a shipped order does not read like a fresh one. */
const WA_OPENING: Record<string, string> = {
  pending: 'طلبك وصلنا وهو بانتظار التأكيد.',
  confirmed: 'تم تأكيد طلبك وجاري تجهيزه.',
  preparing: 'طلبك قيد التجهيز الآن.',
  shipped: 'طلبك تم شحنه وهو في الطريق إليك.',
  fulfilled: 'تم تسليم طلبك.',
  cancelled: 'تم إلغاء طلبك.',
};
/** The ask at the end follows the same state: a shipped order needs an address check, not a confirmation. */
const WA_CLOSING: Record<string, string> = {
  pending: 'لو البيانات كلها صح، رد علينا بكلمة «نعم» ونأكد الطلب على طول.\nولو محتاج تعديل في المقاس أو العنوان قولنا.',
  confirmed: 'لو العنوان ووقت الاستلام مناسبين، رد بكلمة «نعم» ونكمل الشحن.\nولو محتاج تعديل قولنا.',
  preparing: 'لو العنوان ووقت الاستلام مناسبين، رد بكلمة «نعم» ونكمل الشحن.\nولو محتاج تعديل قولنا.',
  shipped: 'لو محتاج تعديل في العنوان أو معاد التسليم قولنا، وهنكلمك قبل التسليم.',
  fulfilled: 'لو فيه أي استفسار عن الطلب إحنا موجودين في أي وقت.',
  cancelled: 'لو حابب تعمل طلب جديد أو فيه أي استفسار، إحنا موجودين في أي وقت.',
};
/** Latin digits for the message: Arabic-Indic numerals and bidi marks read badly inside a WhatsApp bubble. */
const waMoney = (minor: unknown) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(minor || 0) / 100)} ج.م`;
/** The manual WhatsApp handoff: a ready-written confirmation the staff member sends from their own WhatsApp. */
const orderWhatsApp = (order: any, fullPhone?: string) => {
  const customer = order?.customers;
  const digits = waNumber(fullPhone || customer?.phone_normalized);
  if (!digits) return { url: '', text: '' };
  const items = ((order?.online_order_lines || []) as any[]).map((line) => {
    const variant = line.variants || {};
    const name = variant.models?.name || 'قطعة';
    const shape = [variant.color_name, variant.size].filter(Boolean).join(' · ');
    return `• ${name}${shape ? ` — ${shape}` : ''} × ${line.quantity} — ${fmtMoney(Number(line.unit_price_minor) * Number(line.quantity))}`;
  });
  const place = [customer?.governorate, customer?.address].filter(Boolean).join(' — ');
  const text = [
    `أهلاً ${customer?.name || ''}، معاك فريق BIGGEST.`,
    `بخصوص طلبك رقم ${order?.order_no}:`,
    ...items,
    `الإجمالي: ${waMoney(order?.total_minor)}`,
    `طريقة الدفع: ${payLabel(order?.payment_method)}`,
    place ? `التوصيل: ${place}` : '',
    WA_OPENING[String(order?.status || '')] || '',
    WA_CLOSING[String(order?.status || '')] || WA_CLOSING.pending,
  ].filter(Boolean).join('\n');
  return { url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, text };
};

function OrderDrawer({ db, id, role, onClose, onChanged }: { db: any; id: string; role: string; onClose: () => void; onChanged: () => void }) {
  const [order, setOrder] = useState<any>(null);
  const [reservations, setReservations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  // Choosing the empty option used to do nothing at all: the button was disabled and nothing said why.
  const [payEmptyWarning, setPayEmptyWarning] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [payTarget, setPayTarget] = useState('');
  const [payMethod, setPayMethod] = useState('instapay');
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');
  const [note, setNote] = useState('');
  const [needsReserve, setNeedsReserve] = useState(false);
  const activeHolds = reservations.filter((x) => x.status === 'active' && heldNow(x.expires_at));
  const holdEnded = reservations.length > 0 && activeHolds.length === 0 && ['pending','confirmed','preparing','shipped'].includes(String(order?.status || ''));
  // The social account runs the online orders day to day, so it moves them through their states too.
  // Two accounts work one order: the social account runs it, the warehouse takes the goods out. Each sees only the
  // steps that belong to it, so the hand-off is visible instead of implied.
  const isWarehouse = ['stock_keeper', 'branch'].includes(role);
  const canMove = ['super_admin', 'admin', 'online_manager'].includes(role);
  const canShip = isWarehouse && String(order?.status || '') === 'preparing';
  // Payment is the permission's decision, not the role's: 0173 gives it to the social account as well, and the database
  // refuses the call without it, so the screen asks the same question the database asks.
  const [canPay, setCanPay] = useState(false);
  const [fullPhone, setFullPhone] = useState('');
  useEffect(() => { let on = true; db.rpc('has_permission', { p_permission: 'orders.verify_payment' }).then((r: any) => { if (on) setCanPay(r?.data === true); }).catch(() => { if (on) setCanPay(false); }); return () => { on = false; }; }, [db]);
  const canNote = canMove || canPay || role === 'branch';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
    const res = await db.from('online_orders').select('id,order_no,status,payment_status,payment_method,payment_reference,payment_verified_at,shipping_status,subtotal_minor,total_minor,created_at,source,source_campaign,reserved_until,customers(id,name,phone_last4,governorate,address),online_order_lines(quantity,unit_price_minor,variants(id,sku,size,color_name,models(name))),online_order_events(id,kind,from_value,to_value,note,created_at,profiles:profiles!online_order_events_actor_id_fkey(full_name))').eq('id', id).maybeSingle();
      if (res.error) throw res.error;
      if (!res.data) { setOrder(null);setError('الطلب غير موجود. اقفل التفاصيل وحدّث قائمة الطلبات.');return; }
      setOrder(res.data);
      // The full number is answered one order at a time, and only to a role allowed to read it (0315).
      setFullPhone('');
      // One order at a time, for the roles that move orders: the packing sheet needs the number the courier calls.
      const phone = await db.rpc('order_customer_phone', { p_order: id });
      setFullPhone(typeof phone?.data === 'string' ? phone.data : '');
      const rs = await db.from('stock_reservations').select('variant_id,status,expires_at,quantity').eq('order_id', id);
      if (rs.error) throw rs.error;
      setReservations(rs.data || []);
    } catch (reason) {
      console.error('[admin] order details read failed',reason);
      setOrder(null);
      setError('تعذر تحميل تفاصيل الطلب كاملة. اضغط إعادة التحميل قبل اتخاذ أي إجراء.');
    } finally { setLoading(false); }
  }, [db, id]);
  useEffect(() => { void load(); }, [load]);

  // `verify` reads the order back before the drawer says a step happened: the drawer reloads after every action, so
  // a status that came back unchanged would otherwise sit under «تم تحديث الحالة».
  async function run(label: string, fn: () => Promise<any>, after?: () => void, verify?: () => Promise<string | null>) {
    setBusy(true); setError(''); setOk('');
    try {
      const res = await fn();
      if (res?.error) throw new Error(res.error.message);
      const problem = verify ? await verify() : null;
      if (problem) throw new Error(problem);
      setOk(label); after?.(); await load(); onChanged();
      // The confirmation is written at the top of the drawer while the buttons are at the bottom: without this the
      // screen after a successful step looked the same as a screen where nothing happened.
      bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e: any) {
      const msg = String(e?.message || e);
      setNeedsReserve(msg.includes('ORDER_RESERVATION_EXPIRED'));
      setError(errorText(msg));
    } finally { setBusy(false); }
  }

  const move = (to: string) => {
    if (to === 'cancelled') {
      if (cancelReason.trim().length < 3) { setError('اكتب سبب الإلغاء (٣ أحرف على الأقل).'); return; }
      return run('تم إلغاء الطلب وتحرير الحجز', async () => {
        const n = await db.rpc('add_order_note', { p_order: id, p_note: `سبب الإلغاء: ${cancelReason.trim()}` });
        if (n.error) return n;
        return db.rpc('transition_online_order', { p_order: id, p_status: 'cancelled' });
      }, () => { setCancelReason(''); setOrder((o: any) => (o ? { ...o, status: 'cancelled', shipping_status: 'not_shipped' } : o)); });
    }
    if (to === 'fulfilled' && order.payment_status !== 'paid' && !window.confirm('الدفع غير مؤكد بعد (قد يكون دفعًا عند الاستلام). هل تريد تسجيل التسليم وخصم المخزون؟')) return;
    return run(`تم تحديث الحالة: ${ORDER_STATUS[to]}`, () => db.rpc('transition_online_order', { p_order: id, p_status: to }),
      () => setOrder((o: any) => (o ? { ...o, status: to } : o)),
      async () => {
        const { row, error } = await readBack(db, 'online_orders', { id }, 'status');
        if (error) return UNCONFIRMED;
        if (!row) return 'الطلب مش موجود بعد التحديث. ' + MISSING_ROW;
        if (row.status !== to) return `حالة الطلب اتحفظت «${ORDER_STATUS[row.status] || row.status}» مش «${ORDER_STATUS[to] || to}». حدّث الصفحة وتحقق.`;
        return null;
      });
  };

  const customer = order?.customers;
  const wa = order ? orderWhatsApp(order) : { url: '', text: '' };
  const nextPay = order ? NEXT_PAYMENT[order.payment_status] || [] : [];

  // A drawer that is only painted is invisible to a keyboard and to a screen reader: nothing announces it, Tab walks the
  // list behind it, and Escape does nothing. This makes it a dialog in behaviour as well as in markup: focus moves in on
  // open, Tab cycles inside it, Escape closes it, and focus goes back to the row that opened it.
  const drawerRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // onClose is an inline arrow in the list, so keying the trap on it re-ran the whole effect on every parent render:
  // focus jumped back to the drawer's first button after each action and the operator's next click landed elsewhere.
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const node = drawerRef.current;
    if (!node) return;
    const focusables = () => Array.from(node.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
    (focusables()[0] || node).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0]; const last = items[items.length - 1];
      const current = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (current === first || !node.contains(current))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (current === last || !node.contains(current))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      returnFocusRef.current?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="drawer-backdrop">
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="order-drawer-title" tabIndex={-1} ref={drawerRef}>
        <header className="drawer-head"><div><small>طلب إلكتروني</small><h2 id="order-drawer-title">{order?.order_no || '…'}</h2></div><button type="button" className="modal-close static" onClick={onClose} aria-label="إغلاق"><X size={16} /></button></header>
        {loading && !order && <div className="loading-line"><span />جارٍ التحميل…</div>}
        {error && !order && <div className="notice error" role="alert">{error} <button type="button" className="secondary-action" disabled={loading} onClick={()=>void load()}>إعادة التحميل</button></div>}
        {order && (
          <div className="drawer-body" ref={bodyRef}>
            {error && <div className="inline-error" role="alert">{error} {error.includes('إعادة التحميل') && <button type="button" className="secondary-action" disabled={loading} onClick={()=>void load()}>إعادة التحميل</button>}</div>}
            {ok && <div className="notice success">{ok}</div>}
            {(needsReserve || holdEnded) && canMove && <button type="button" className="secondary-action" disabled={busy} onClick={() => run('أُعيد حجز المخزون', () => db.rpc('re_reserve_online_order', { p_order: id }), () => setNeedsReserve(false))}><RefreshCw size={14} /> إعادة حجز المخزون</button>}

            <div className="drawer-states">
              <Badge kind="status" value={order.status} labels={ORDER_STATUS} />
              <Badge kind="payment" value={order.payment_status} labels={PAYMENT_STATUS} />
              <span className="state grey">{SHIPPING_STATUS[order.shipping_status] || order.shipping_status}</span>
            </div>

            <section className="drawer-section"><h3>العميل</h3>
              <dl className="kv"><dt>الاسم</dt><dd>{customer?.name || '—'}</dd><dt>الهاتف</dt><dd dir="ltr">{fullPhone ? customerPhoneFor(role, fullPhone) : maskCustomerPhone(customer?.phone_last4 || '')}</dd><dt>المحافظة</dt><dd>{customer?.governorate || '—'}</dd><dt>العنوان</dt><dd>{customer?.address || '—'}</dd></dl>
              {wa.url && seesCustomerPhone(role) && <><a className="secondary-action" href={wa.url} target="_blank" rel="noreferrer"><MessageCircle size={14} /> إرسال رسالة واتساب للعميل</a>
                <p className="form-hint">فتح واتساب أو إرسال رسالة لا يغيّر حالة الدفع. الدفع يُسجَّل «مدفوع» فقط بعد تحقق فعلي من مستخدم مخوّل.</p></>}
            </section>

            <section className="drawer-section"><h3>البنود</h3>
              <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الحجز</th></tr></thead><tbody>
                {(order.online_order_lines || []).map((l: any, i: number) => {
                  const r = reservations.filter((x) => x.variant_id === l.variants?.id && x.status === 'active' && heldNow(x.expires_at));
                  return <tr key={i}><td data-label="الصنف">{l.variants?.models?.name} <span className="code-text">{l.variants?.sku}</span><br /><small>{l.variants?.color_name} · {l.variants?.size}</small></td><td data-label="الكمية">{l.quantity}</td><td data-label="السعر">{money(l.unit_price_minor)}</td>
                    <td data-label="الحجز">{r.length ? <span className="state green">محجوز</span> : ['cancelled', 'fulfilled'].includes(order.status) ? '—' : <span className="state amber">غير محجوز</span>}</td></tr>;
                })}
              </tbody></table></div>
              <dl className="kv"><dt>الإجمالي</dt><dd><b>{money(order.total_minor)}</b></dd><dt>المصدر</dt><dd>{sourceText(order.source)}{order.source_campaign ? ` · ${order.source_campaign}` : ''}</dd><dt>أُنشئ</dt><dd>{when(order.created_at)}</dd>{['pending','confirmed','preparing','shipped'].includes(order.status) && activeHolds.length>0 && <><dt>الحجز</dt><dd>{activeHolds.every((x:any)=>!x.expires_at||String(x.expires_at)==='infinity')?'مستمر حتى التسليم أو الإلغاء':`حتى ${when(activeHolds.map((x:any)=>x.expires_at).sort().at(-1))}`} · منذ {hoursSince(order.created_at)} ساعة</dd></>}{holdEnded && <><dt>الحجز</dt><dd><span className="state amber">انتهى الحجز ورجع المخزون للمتاح — استخدم إعادة حجز المخزون أو ألغِ الطلب</span></dd></>}{order.status==='pending' && reservations.some(x=>x.status==='active') && hoursSince(order.created_at)>=48 && <><dt>ملاحظة</dt><dd><span className="state amber">طلب قديم لسه محجوز المخزون — راجعه وأكّده أو ألغيه</span></dd></>}</dl>
            </section>

            {canShip && <div className="drawer-actions"><button type="button" disabled={busy} className="primary-action" onClick={() => move('shipped')}>تم صرف الطلب من المخزن <ArrowRight size={15}/></button></div>}
            {/* The warehouse picks against paper: one A4 sheet, printed from the browser, and it goes inside the parcel.
                A second copy is the same sheet with the same number, and the log says who printed it and when. */}
            <div className="drawer-actions">
              <PrintAction db={db} kind="order_sheet" reference={id} meta={{ order_no: order.order_no }} firstLabel="الطلب على A4" />
            </div>
            {canMove && (NEXT_STATUS[order.status] || []).length > 0 && (
              <section className="drawer-section"><h3>حالة الطلب</h3>
                {(NEXT_STATUS[order.status] || []).includes('cancelled') && <label className="form-field"><span>سبب الإلغاء (مطلوب عند الإلغاء)</span><input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="مثال: العميل ألغى عبر واتساب" /></label>}
                <div className="drawer-actions">{(NEXT_STATUS[order.status] || []).filter((to) => to !== 'shipped' && to !== 'fulfilled').filter((to) => canMove || to === 'shipped').filter((to) => !(isWarehouse && to !== 'shipped')).map((to) => <button key={to} type="button" disabled={busy} className={to === 'cancelled' ? 'table-action danger' : 'primary-action compact'} onClick={() => move(to)}>{ACTION_LABEL[to]}</button>)}</div>
                {order.payment_status === 'paid' && (NEXT_STATUS[order.status] || []).includes('cancelled') && <p className="form-hint"><AlertTriangle size={12} /> الطلب مدفوع: لا يمكن إلغاؤه قبل تسجيل الاسترداد.</p>}
              </section>
            )}

            {/* The two steps that take an order out of the door. They are always drawn, so nobody reads a step that is
                not open yet as a step that does not exist: the one that is not allowed is disabled and says what comes
                first. The shipping line above follows these moves (0251). */}
            {(canMove || isWarehouse) && !['cancelled','fulfilled','returned'].includes(String(order.status)) && (
              <section className="drawer-section"><h3>الشحن والتسليم</h3>
                <p className="form-hint">الشحن: {SHIPPING_STATUS[order.shipping_status] || order.shipping_status} · الطلب: {ORDER_STATUS[order.status] || order.status}</p>
                <div className="drawer-actions">
                  {(['shipped','fulfilled'] as const).map((to) => {
                    const next = (NEXT_STATUS[order.status] || []).includes(to);
                    const allowed = next && (canMove || (isWarehouse && to === 'shipped'));
                    return <button key={to} type="button" disabled={busy || !allowed} className={to === 'fulfilled' ? 'secondary-action' : 'primary-action compact'} onClick={() => move(to)}>{ACTION_LABEL[to]}</button>;
                  })}
                </div>
                {!canMove && !isWarehouse && <p className="form-hint">الشحن من صلاحية مسؤول المتجر أو المخزنجي.</p>}
                {!((NEXT_STATUS[order.status] || []).includes('shipped') || (NEXT_STATUS[order.status] || []).includes('fulfilled')) && (
                  <p className="form-hint">«تم الشحن» يتفتح بعد «بدء التجهيز»، و«تم التسليم» بعد الشحن. لو الزرار مقفول، اعمل الخطوة اللي قبله من قسم «حالة الطلب».</p>
                )}
                {order.status === 'shipped' && order.payment_status !== 'paid' && <p className="form-hint"><AlertTriangle size={12} /> الدفع لسه مش مؤكد — التسليم هيسألك تأكيد قبل ما يخصم المخزون.</p>}
              </section>
            )}

            {['shipped','fulfilled'].includes(String(order.status)) && (
              <section className="drawer-section"><h3>مرتجع</h3>
                <label className="form-field"><span>سبب الإرجاع</span><input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="مثال: العميل رفض الاستلام" /></label>
                <button type="button" className="secondary-action" disabled={busy} onClick={() => run('تم تسجيل المرتجع وإرجاع المخزون', () => db.rpc('return_online_order', { p_order: id, p_reason: returnReason.trim() }))}>تسجيل مرتجع وإرجاع المخزون</button>
                <p className="form-hint">يجب تسجيل استرداد الدفع أولًا، والمخزون يرجع لمخزن المتجر الإلكتروني.</p>
              </section>
            )}
            {canPay && nextPay.length > 0 && (
              <section className="drawer-section"><h3>الدفع</h3>
                <div className="form-grid">
                  <label className="form-field"><span>الحالة الجديدة</span><select value={payTarget} onChange={(e) => { setPayTarget(e.target.value); setPayEmptyWarning(false); }}><option value="">اختر…</option>{nextPay.map((s) => <option key={s} value={s}>{PAYMENT_STATUS[s]}</option>)}</select></label>
                  <label className="form-field"><span>طريقة الدفع</span><select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>{Object.entries(PAY_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label className="form-field"><span>مرجع التحويل / رقم العملية</span><input value={payRef} onChange={(e) => setPayRef(e.target.value)} dir="ltr" /></label>
                  <label className="form-field"><span>ملاحظة التحقق</span><input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="تم مطابقة التحويل مع كشف الحساب" /></label>
                </div>
                {payEmptyWarning && <div className="inline-error" role="alert">اختر الحالة الجديدة أولًا — لا يوجد ما يُحفظ بدون اختيار.</div>}
                <BusyButton type="button" className="primary-action compact" busy={busy} busyLabel="جارٍ حفظ الدفع…" onClick={() => { if (!payTarget) { setPayEmptyWarning(true); return; } setPayEmptyWarning(false); void run(`تم تحديث حالة الدفع: ${PAYMENT_STATUS[payTarget]}`, () => db.rpc('set_order_payment_status', { p_order: id, p_status: payTarget, p_method: payMethod, p_reference: payRef.trim() || null, p_note: payNote.trim() || null }), () => { setPayTarget(''); setPayRef(''); setPayNote(''); }, async () => {
                    // The payment state decides whether the order is shipped as paid: report the stored one, not the click.
                    const { row, error } = await readBack(db, 'online_orders', { id }, 'payment_status');
                    if (error) return UNCONFIRMED;
                    if (!row) return 'الطلب مش موجود بعد التحديث. ' + MISSING_ROW;
                    if (row.payment_status !== payTarget) return `حالة الدفع اتحفظت «${PAYMENT_STATUS[row.payment_status] || row.payment_status}» مش «${PAYMENT_STATUS[payTarget] || payTarget}». حدّث الصفحة وتحقق.`;
                    return null;
                  }); }}>حفظ حالة الدفع</BusyButton>
                {order.payment_verified_at && <p className="form-hint">آخر تحقق: {when(order.payment_verified_at)} · المرجع: {order.payment_reference || '—'}</p>}
              </section>
            )}

            <section className="drawer-section"><h3>سجل الطلب</h3>
              {canNote && <div className="inline-form"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ملاحظة داخلية…" /><button type="button" className="table-action" disabled={busy || note.trim().length < 2} onClick={() => run('أُضيفت الملاحظة', () => db.rpc('add_order_note', { p_order: id, p_note: note }), () => setNote(''))}>إضافة</button></div>}
              <ol className="timeline">
                {[...(order.online_order_events || [])].sort((a: any, b: any) => +new Date(b.created_at) - +new Date(a.created_at)).map((e: any) => (
                  <li key={e.id}><b>{e.kind === 'created' ? 'إنشاء الطلب' : e.kind === 'status' ? `الحالة: ${ORDER_STATUS[e.from_value] || e.from_value} ← ${ORDER_STATUS[e.to_value] || e.to_value}` : e.kind === 'payment' ? `الدفع: ${PAYMENT_STATUS[e.from_value] || e.from_value} ← ${PAYMENT_STATUS[e.to_value] || e.to_value}` : e.kind === 'shipping' ? `الشحن: ${SHIPPING_STATUS[e.to_value] || e.to_value}` : 'ملاحظة'}</b>
                    {e.note && <small>{e.note}</small>}<em>{when(e.created_at)}{e.profiles?.full_name ? ` · ${e.profiles.full_name}` : ''}</em></li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </aside>
      {order && (
        <section className="order-print-sheet" aria-hidden="true">
          <header className="ops-head">
            <div className="ops-brand"><img src="/brand/logo-black.png" alt="BIGGEST" style={{ height: '12mm', width: 'auto', maxWidth: '52mm', display: 'block', marginBottom: '2mm' }} /><small>ملابس رجالي — مقاسات كبيرة</small><small>ورقة تجهيز وشحن الطلب</small></div>
            <div className="ops-meta">
              <b>طلب {order.order_no}</b>
              <small>تاريخ الطلب: {when(order.created_at)}</small>
              <small>حالة الطلب: {ORDER_STATUS[order.status] || order.status}</small>
              <small>حالة الدفع: {PAYMENT_STATUS[order.payment_status] || order.payment_status}</small>
            </div>
          </header>
          <section className="ops-block">
            <h4>بيانات العميل</h4>
            <dl className="ops-kv">
              <dt>الاسم</dt><dd>{customer?.name || '—'}</dd>
              <dt>الهاتف</dt><dd dir="ltr">{fullPhone ? customerPhoneFor(role, fullPhone) : maskCustomerPhone(customer?.phone_last4 || '')}</dd>
              <dt>المحافظة</dt><dd>{customer?.governorate || '—'}</dd>
              <dt>العنوان</dt><dd>{customer?.address || '—'}</dd>
            </dl>
          </section>
          <table className="ops-table">
            <thead><tr><th className="ops-tick">تم</th><th>الصنف</th><th>الكود</th><th>المقاس / اللون</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
            <tbody>
              {(order.online_order_lines || []).map((l: any, i: number) => (
                <tr key={i}>
                  <td className="ops-tick"><span className="ops-box" /></td>
                  <td>{l.variants?.models?.name || '—'}</td>
                  <td className="code-text" dir="ltr">{l.variants?.sku || '—'}</td>
                  <td>{[l.variants?.size, l.variants?.color_name].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{l.quantity}</td>
                  <td>{money(l.unit_price_minor)}</td>
                  <td>{money(Number(l.unit_price_minor) * Number(l.quantity))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={6}>الإجمالي</td><td><b>{money(order.total_minor)}</b></td></tr></tfoot>
          </table>
          <footer className="ops-foot">
            <div>المصدر: {sourceText(order.source)}</div>
            <div>توقيع من جهّز الطلب: ............................</div>
            <div>توقيع المندوب: ............................</div>
          </footer>
        </section>
      )}
    </div>
  );
}

/**
 * What an order is waiting for, and for how long. Two piles were sitting in this table with nothing saying so: money the
 * customer already paid against orders nobody moved (40 orders, 49,020 EGP), and transfers nobody verified (11 orders
 * since 26 October, 16,100 EGP). A shop that cannot see the age of a paid order cannot chase it.
 */
function orderFollowUp(row: any): { label: string; tone: string } | null {
  const created = Date.parse(String(row.created_at || ''));
  if (!Number.isFinite(created)) return null;
  const hours = (Date.now() - created) / 3_600_000;
  const open = ['pending', 'confirmed', 'preparing'].includes(String(row.status));
  if (row.payment_status === 'paid' && open && hours >= 24) return { label: `مدفوع ومستني ${Math.floor(hours / 24)} يوم`, tone: 'red' };
  if (row.payment_status === 'awaiting_verification' && hours >= 48) return { label: `تحقق الدفع معلّق ${Math.floor(hours / 24)} يوم`, tone: 'amber' };
  return null;
}

export default function OrdersPanel({ db, companyId, role }: { db: any; companyId: string; role: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const options = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));
  const filters: FilterDef[] = [
    { key: 'status', label: 'حالة الطلب', kind: 'select', column: 'status', options: options(ORDER_STATUS) },
    { key: 'payment', label: 'حالة الدفع', kind: 'select', column: 'payment_status', options: options(PAYMENT_STATUS) },
    { key: 'shipping', label: 'الشحن', kind: 'select', column: 'shipping_status', options: options(SHIPPING_STATUS) },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' },
    { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  const columns: Col[] = [
    { key: 'no', header: 'رقم الطلب', sort: 'order_no', render: (r) => <span className="code-text">{r.order_no}</span>, exportValue: (r) => r.order_no },
    { key: 'cust', header: 'العميل', render: (r) => r.customers ? `${r.customers.name} · ${r.customers.phone_last4}` : '—', exportValue: (r) => r.customers?.name },
    { key: 'gov', header: 'المحافظة', render: (r) => r.customers?.governorate || '—', exportValue: (r) => r.customers?.governorate },
    { key: 'status', header: 'الحالة', sort: 'status', render: (r) => <Badge kind="status" value={r.status} labels={ORDER_STATUS} />, exportValue: (r) => ORDER_STATUS[r.status] },
    { key: 'pay', header: 'الدفع', sort: 'payment_status', render: (r) => <Badge kind="payment" value={r.payment_status} labels={PAYMENT_STATUS} />, exportValue: (r) => PAYMENT_STATUS[r.payment_status] },
    { key: 'ship', header: 'الشحن', render: (r) => SHIPPING_STATUS[r.shipping_status] || r.shipping_status, exportValue: (r) => SHIPPING_STATUS[r.shipping_status] },
    // The row no longer carries the full number (0315), so this column shows the four digits that identify the customer
    // and the WhatsApp handoff lives in the order's drawer, where the number is fetched for a role allowed to see it.
    { key: 'wa', header: 'الهاتف', render: (r) => <span className="code-text" dir="ltr">{maskCustomerPhone(r.customers?.phone_last4 || '')}</span>, exportValue: (r) => String(r.customers?.phone_last4 || '') },
    { key: 'follow', header: 'متابعة', render: (r) => { const f = orderFollowUp(r); return f
      ? <span className={f.tone === 'red' ? 'state red' : 'state amber'}>{f.label}</span>
      : <span className="muted">—</span>; }, exportValue: (r) => orderFollowUp(r)?.label || '' },
    { key: 'total', header: 'الإجمالي', sort: 'total_minor', render: (r) => <b>{money(r.total_minor)}</b>, exportValue: (r) => Number(r.total_minor) / 100 },
    { key: 'created', header: 'التاريخ', sort: 'created_at', nowrap: true, render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  return (
    <section className="data-panel">
      <div className="panel-heading"><div><b>الطلبات الإلكترونية</b><small>اضغط على أي طلب لعرض التفاصيل وإدارة الحالة والدفع</small></div></div>
      <ServerTable db={db} table="online_orders" select="id,order_no,status,payment_status,payment_method,shipping_status,total_minor,created_at,customers(id,name,phone_last4,governorate,address),online_order_lines(quantity,unit_price_minor,variants(id,sku,size,color_name,models(name)))"
        base={[['company_id', 'eq', companyId]]} columns={columns} filters={filters} searchColumns={['order_no']} searchPlaceholder="رقم الطلب…"
        defaultSort={{ column: 'created_at', asc: false }} onRowClick={(r) => setOpenId(r.id)} refreshKey={refresh} exportName="online-orders"
        canExport={['super_admin', 'admin'].includes(role)} emptyTitle="لا توجد طلبات إلكترونية" emptyHint="ستظهر هنا الطلبات القادمة من المتجر." />
      {openId && <OrderDrawer db={db} id={openId} role={role} onClose={() => setOpenId(null)} onChanged={() => setRefresh((n) => n + 1)} />}
    </section>
  );
}
