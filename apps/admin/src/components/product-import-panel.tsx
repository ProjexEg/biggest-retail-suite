'use client';

import { useState } from 'react';

type Props = { db: any; categories: any[]; canEdit: boolean; onDone: () => void; notify: (m: string) => void };
type Preview = { sourceUrl: string; title: string; description: string; brand: string; sku: string; priceMinor: number | null; images: string[]; sizes: string[]; colors: string[]; extractedFrom: string };

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8787';
const RIGHTS: Array<[string, string]> = [['own_product', 'منتج يخص BIGGEST (صوري/بياناتي)'], ['supplier_permission', 'لدي إذن من المورد/المصنع'], ['licensed', 'مرخّص لي استخدامه'], ['public_domain', 'ملكية عامة']];

/** Import a product draft from a public product page. Always creates an UNPUBLISHED draft and records the source and rights basis. */
export function ProductImportPanel({ db, categories, canEdit, onDone, notify }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<Preview | null>(null);
  const [f, setF] = useState({ code: '', name: '', description: '', price: '', category: '', sizes: '', colors: '', rights: 'supplier_permission', note: '', confirm: false, images: 'link' as 'none' | 'link' | 'copy' });
  const [picked, setPicked] = useState<string[]>([]);

  async function token() { const { data: s } = await db.auth.getSession(); return s.session?.access_token || ''; }
  async function send(path: string, method: 'POST' | 'DELETE', body?: unknown) {
    // A stalled connection must end in a message, not a spinner that never stops: 20s then the caller shows the error.
    const res = await fetch(`${API}${path}`, { method, signal: AbortSignal.timeout(20_000), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || json.error || 'تعذر تنفيذ الطلب.');
    return json;
  }
  const post = (path: string, body: unknown) => send(path, 'POST', body);
  async function preview() {
    setBusy(true); setError(''); setData(null);
    try {
      const r = await post('/v1/admin/import/preview', { url: url.trim() });
      const p: Preview = r.product;
      setData(p); setPicked(p.images.slice(0, 5));
      setF((x) => ({ ...x, code: (p.sku || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) || '', name: p.title, description: p.description, price: p.priceMinor ? String(p.priceMinor / 100) : '', sizes: p.sizes.join(', '), colors: p.colors.join(', ') || 'افتراضي' }));
    } catch (e) { setError(e instanceof Error ? e.message : 'تعذر جلب المنتج.'); } finally { setBusy(false); }
  }
  async function create() {
    if (!data) return;
    setBusy(true); setError('');
    try {
      const sizes = f.sizes.split(',').map((s) => s.trim()).filter(Boolean), colors = f.colors.split(',').map((s) => s.trim()).filter(Boolean);
      const priceMinor = Math.round(Number(f.price) * 100);
      if (f.name.trim().length < 2) throw new Error('اسم المنتج مطلوب.');
      if (!Number.isFinite(priceMinor) || priceMinor < 1) throw new Error('أدخل سعرًا صحيحًا بالجنيه.');
      if (!sizes.length || !colors.length) throw new Error('أدخل مقاسًا ولونًا واحدًا على الأقل.');
      if (f.code.trim().length < 2) throw new Error('أدخل كود الموديل.');
      if (!f.confirm) throw new Error('يجب الإقرار بحقك في استخدام النص والصور.');
      const created = await db.rpc('create_model_with_variants', { p_code: f.code.trim(), p_name: f.name.trim(), p_price_minor: priceMinor, p_description: f.description.trim(), p_category: f.category || null, p_variants: sizes.flatMap((size) => colors.map((colorName) => ({ size, colorName }))) });
      if (created.error) throw created.error;
      // The function answers with {modelId, ...}; a build talking to an older database can get the bare id or `id`.
      // Without an id the finalize call posted `undefined` and the cleanup deleted `/models/undefined`, so the draft
      // stayed in the catalogue with a message that said it could not be removed.
      const modelId = typeof created.data === 'string' ? created.data : (created.data?.modelId ?? created.data?.id ?? null);
      if (!modelId) throw new Error('الموديل اتعمل لكن الخادم ما رجّعش رقمه، فسجل المصدر مااتسجلش. افتح قسم الموديلات وتأكد من المسودة قبل ما تكرر.');
      try {
        await post('/v1/admin/import/finalize', { modelId, sourceUrl: data.sourceUrl, sourceTitle: data.title.slice(0, 200), rightsBasis: f.rights, rightsNote: f.note || undefined, imagesMode: f.images, images: f.images === 'none' ? [] : picked });
      } catch (finalizeError) {
        // The model row was written and its source record was not: an unpublished draft nobody can trace back to a page
        // or a rights basis. It is removed rather than left in the catalogue, and the message says which step failed.
        try { await send(`/v1/admin/models/${modelId}`, 'DELETE'); }
        catch {
          throw new Error(`اتعملت المسودة «${f.name.trim()}» لكن سجل المصدر مااتسجلش، ومحاولة حذفها فشلت كمان — المنتج موجود في قسم الموديلات، احذفه من هناك أو أعد المحاولة.`);
        }
        throw new Error(`مااتعملتش المسودة: ${finalizeError instanceof Error ? finalizeError.message : 'سجل المصدر والحقوق مااتسجلش'} — والمنتج اللي اتعمل اتشال تاني. جرّب تاني.`);
      }
      notify('تم إنشاء مسودة المنتج. راجعها وانشرها من قسم الموديلات.');
      setData(null); setUrl(''); onDone();
    } catch (e: any) { setError(e?.message || 'تعذر إنشاء المسودة.'); } finally { setBusy(false); }
  }

  return <div className="editor-block">
    <div className="block-head"><b>استيراد منتج من رابط</b><small>للمنتجات التي تملك حق استخدامها فقط</small></div>
    <div className="link-row" style={{ gridTemplateColumns: '1fr auto' }}>
      <input dir="ltr" value={url} disabled={!canEdit || busy} placeholder="https://supplier.example/products/polo-3xl" onChange={(e) => setUrl(e.target.value)} aria-label="رابط المنتج" />
      <button className="primary-action" disabled={!canEdit || busy || !/^https:\/\//i.test(url.trim())} onClick={preview}>{busy && !data ? 'جارٍ الجلب…' : 'جلب البيانات'}</button>
    </div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {data && <div className="editor-stack">
      <p className="form-hint">المصدر: <span dir="ltr">{data.sourceUrl}</span> · طريقة الاستخراج: {data.extractedFrom}. راجع كل حقل؛ يُحفظ كمسودة غير منشورة.</p>
      <div className="color-grid">
        <label className="field-col"><span>الاسم</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field-col"><span>كود الموديل</span><input dir="ltr" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
        <label className="field-col"><span>السعر (جنيه)</span><input type="number" min="1" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label>
        <label className="field-col"><span>التصنيف</span><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">بدون</option>{categories.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="field-col"><span>المقاسات (مفصولة بفاصلة)</span><input dir="ltr" value={f.sizes} onChange={(e) => setF({ ...f, sizes: e.target.value })} placeholder="2XL, 3XL, 4XL" /></label>
        <label className="field-col"><span>الألوان (مفصولة بفاصلة)</span><input value={f.colors} onChange={(e) => setF({ ...f, colors: e.target.value })} /></label>
      </div>
      <label className="field-col"><span>الوصف</span><textarea rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      {data.images.length > 0 && <div className="editor-block"><b>الصور ({picked.length} مختارة)</b>
        <div className="preset-row">{data.images.slice(0, 8).map((src) => <label key={src} className="preset-chip" style={{ padding: 6 }}><input type="checkbox" checked={picked.includes(src)} onChange={(e) => setPicked(e.target.checked ? [...picked, src] : picked.filter((x) => x !== src))} />
          {/* eslint-disable-next-line @next/next/no-img-element */}<img src={src} alt="" width={64} height={64} referrerPolicy="no-referrer" style={{ objectFit: 'cover', borderRadius: 6 }} /></label>)}</div>
        <label className="field-col"><span>طريقة حفظ الصور</span><select value={f.images} onChange={(e) => setF({ ...f, images: e.target.value as any })}>
          <option value="link">ربط خارجي (لا ننسخ الملف)</option><option value="copy">نسخ إلى تخزين BIGGEST (يتطلب R2)</option><option value="none">بدون صور</option></select></label></div>}
      <label className="field-col"><span>أساس حقك في الاستخدام</span><select value={f.rights} onChange={(e) => setF({ ...f, rights: e.target.value })}>{RIGHTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="field-col"><span>ملاحظة</span><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="مثال: اتفاق توريد رقم …" /></label>
      <label className="category-toggle"><input type="checkbox" checked={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.checked })} /> أقرّ بأن لدي الحق في استخدام نص وصور هذا المنتج في متجر BIGGEST.</label>
      <div className="row-actions"><button className="primary-action" disabled={busy || !canEdit} onClick={create}>{busy ? 'جارٍ الإنشاء…' : 'إنشاء مسودة المنتج'}</button><button className="secondary-action" onClick={() => setData(null)}>إلغاء</button></div>
    </div>}
  </div>;
}
