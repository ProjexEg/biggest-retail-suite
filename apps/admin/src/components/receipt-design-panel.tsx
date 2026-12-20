'use client';
import { useEffect, useMemo, useState } from 'react';
import { invoiceHtml, invoiceReceiptHtml, type Invoice, type ReceiptDesign } from '@/lib/invoice-document';

/**
 * The receipt designer. One design for the whole company: the office writes the line above the mark and the line under
 * the total, decides whether the mark prints, how heavy the type is and how wide the side margins are, and sees the A4
 * sheet and the 80mm roll side by side while doing it. Branch name, address and phone are never typed here - they come
 * from the branch that prints, so one design serves every shop.
 */

const SAMPLE: Invoice = {
  invoiceNo: 'INV-000123', at: new Date().toISOString(), branch: 'فرع القاهرة', branchAddress: 'شارع الجلاء، القاهرة', branchPhone: '0100 000 0000',
  customer: 'عميل نقدي', paymentMethod: 'نقدي', cashier: 'محمد سامي', subtotalMinor: 240000, discountMinor: 20000, totalMinor: 220000, paidMinor: 220000, returnWindowDays: 14,
  lines: [
    { name: 'قميص كلاسيك ساتان', sku: '0011-02-7XL', size: '7XL', color: 'أسود', quantity: 2, unitPriceMinor: 120000 },
    { name: 'تيشيرت رقبة V', sku: '0003-03-7XL', size: '7XL', color: 'رمادي', quantity: 1, unitPriceMinor: 100000 },
  ],
};

export default function ReceiptDesignPanel({ db, notify }: { db: any; notify: (m: string) => void }) {
  const [design, setDesign] = useState<ReceiptDesign>({ header: '', footer: '', logo: true, weight: 'medium', marginMm: 6, showCashier: true });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!db) return;
    let alive = true;
    db.rpc('receipt_design').then(({ data, error: failure }: any) => {
      if (!alive) return;
      // A database without the design function yet (the migration has not been applied) is not an error the person
      // can do anything about: the screen opens on the defaults and saves the moment the function exists.
      const missing = /receipt_design|does not exist|PGRST202/i.test(String(failure?.message || failure?.code || ''));
      if (failure && !missing) { setError('تعذر قراءة التصميم الحالي. أعد المحاولة.'); setLoading(false); return; }
      // receipt_design() returns a parsed object; the string branch stays for a database that still hands back the raw
      // text row, so the screen works either way.
      const saved = typeof data === 'string' ? JSON.parse(data || '{}') : (data || {});
      setDesign({ header: '', footer: '', logo: true, weight: 'medium', marginMm: 6, showCashier: true, ...saved });
      setLoading(false);
    });
    return () => { alive = false; };
  }, [db]);

  const a4 = useMemo(() => invoiceHtml(SAMPLE, 'BIGGEST', design), [design]);
  const roll = useMemo(() => invoiceReceiptHtml(SAMPLE, 'BIGGEST', design), [design]);

  async function save() {
    setBusy(true); setError('');
    try {
      const { error: failure } = await db.rpc('set_setting', { p_key: 'receipt.design', p_value: JSON.stringify(design) });
      if (failure) {
        const text = String(failure.message || '');
        setError(/RECEIPT_DESIGN_NOT_JSON|RECEIPT_DESIGN_NOT_OBJECT/.test(text)
          ? 'التصميم لازم يكون بيانات صحيحة. اضغط حفظ تاني، ولو اتكرر أبلغ مدير النظام.'
          : text.includes('FORBIDDEN')
            ? 'التصميم بيتحفظ من حساب مدير نظام أو سوبر أدمن.'
            : 'تعذر حفظ التصميم. أعد المحاولة.');
        return;
      }
      // The design is what every branch prints from now on, so the row is read back and compared field by field: a save
      // that landed on a different margin or a dropped footer used to be announced as done, and the next invoice would
      // have printed it.
      const { data: stored, error: readError } = await db.rpc('receipt_design');
      if (readError) { setError('اتعمل طلب الحفظ، لكن تعذر التأكد من التصميم المحفوظ. أعد تحميل الصفحة قبل الطباعة.'); return; }
      const saved = { header: '', footer: '', logo: true, weight: 'medium', marginMm: 6, showCashier: true, ...(typeof stored === 'string' ? JSON.parse(stored || '{}') : (stored || {})) };
      const differs = ['header', 'footer', 'logo', 'weight', 'marginMm', 'showCashier'].filter((key) => String((saved as any)[key] ?? '') !== String((design as any)[key] ?? ''));
      if (differs.length) { setError(`التصميم ما اتحفظش زي ما اخترته: ${differs.join('، ')}. أعد الحفظ، ولو اتكرر أبلغ مدير النظام.`); return; }
      notify('تم حفظ تصميم الفاتورة، ويطبّق على كل الفروع من الطبعة الجاية.');
    } catch {
      setError('تعذر الوصول لقاعدة البيانات. أعد المحاولة.');
    } finally { setBusy(false); }
  }

  return <section className="data-panel">
    <div className="panel-heading"><div><b>تصميم الفاتورة والإيصال</b><small>تصميم واحد لكل الفروع: اسم الفرع وعنوانه وتليفونه بيتكتبوا من الفرع اللي بيطبع، مش من هنا. اللي بتغيّره هنا بيظهر في A4 وفي رول ٨٠ مم.</small></div>
      <button type="button" className="primary-action" disabled={busy || loading} onClick={() => void save()}>{busy ? 'جارٍ الحفظ…' : 'حفظ التصميم'}</button></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {loading ? <div className="loading-line"><span />جارٍ تحميل التصميم…</div> : <>
      <div className="form-grid">
        <label className="form-field"><span>السطر اللي فوق الشعار (اختياري)</span><input value={design.header || ''} maxLength={80} placeholder="BIGGEST - ملابس رجالي بمقاسات كبيرة" onChange={(e) => setDesign({ ...design, header: e.target.value })} /></label>
        <label className="form-field"><span>السطر اللي تحت الإجمالي (اختياري)</span><input value={design.footer || ''} maxLength={120} placeholder="مثال: شكرًا لزيارتك — الاستبدال خلال 14 يومًا بالفاتورة" onChange={(e) => setDesign({ ...design, footer: e.target.value })} /></label>
        <label className="form-field"><span>وزن الخط</span><select value={design.weight || 'medium'} onChange={(e) => setDesign({ ...design, weight: e.target.value as ReceiptDesign['weight'] })}>
          <option value="normal">عادي</option><option value="medium">متوسط</option><option value="bold">عريض</option>
        </select></label>
        <label className="form-field"><span>الهامش الجانبي (مم)</span><input type="number" min={0} max={20} value={Number(design.marginMm ?? 6)} onChange={(e) => setDesign({ ...design, marginMm: Number(e.target.value) })} /></label>
        <label className="form-field"><span>الشعار</span><select value={design.logo === false ? 'off' : 'on'} onChange={(e) => setDesign({ ...design, logo: e.target.value === 'on' })}>
          <option value="on">يتطبع</option><option value="off">بدون شعار</option>
        </select></label>
        <label className="form-field"><span>اسم الكاشير</span><select value={design.showCashier === false ? 'off' : 'on'} onChange={(e) => setDesign({ ...design, showCashier: e.target.value === 'on' })}>
          <option value="on">يتطبع</option><option value="off">بدون اسم</option>
        </select></label>
      </div>
      <div className="receipt-preview-grid">
        <div><div className="panel-heading"><div><b>A4</b><small>ورقة العميل</small></div></div><iframe title="معاينة A4" className="receipt-preview a4" srcDoc={a4} /></div>
        <div><div className="panel-heading"><div><b>رول ٨٠ مم</b><small>إيصال الكاشير</small></div></div><iframe title="معاينة الرول" className="receipt-preview roll" srcDoc={roll} /></div>
      </div>
    </>}
  </section>;
}
