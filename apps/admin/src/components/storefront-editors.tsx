'use client';

import { useMemo, useState } from 'react';
import PromptModal from './prompt-modal';

/**
 * Typed editors for storefront setting groups that are awkward as raw fields: theme, SEO, navigation, size guide, marketing.
 * They read and write the same JSON text the page saves, so validation and persistence stay in one place.
 */

type Json = Record<string, any>;
type EditorProps = { jsonText: string; onChange: (next: string) => void; disabled: boolean };

function useValue(jsonText: string, onChange: (next: string) => void) {
  return useMemo(() => {
    let value: Json = {};
    let invalid = false;
    try { const parsed = JSON.parse(jsonText); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed; else invalid = true; } catch { invalid = true; }
    const set = (patch: Json) => onChange(JSON.stringify({ ...value, ...patch }, null, 2));
    return { value, invalid, set };
  }, [jsonText, onChange]);
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const Invalid = () => <div className="notice error">صيغة البيانات الحالية غير صحيحة. افتح قالب JSON في الأسفل وأصلحها.</div>;

/* ---------------------------------------------------------------- Theme */
const PRESETS: Array<{ name: string; accent: string; ink: string; paper: string; dark: string }> = [
  { name: 'ذهبي هادئ (الافتراضي)', accent: '#b58a63', ink: '#171916', paper: '#fbfaf7', dark: '#191c18' },
  { name: 'أزرق ملكي', accent: '#2f5d9e', ink: '#12202f', paper: '#f7f9fc', dark: '#13233a' },
  { name: 'أخضر زيتوني', accent: '#6b7d3a', ink: '#1b2016', paper: '#f9faf5', dark: '#222b19' },
  { name: 'عنابي', accent: '#8c3b4a', ink: '#24161a', paper: '#fbf8f8', dark: '#2a1218' },
];
const COLOR_FIELDS: Array<[string, string, string]> = [
  ['accent', 'اللون المميز', 'الأزرار الثانوية والخطوط الزخرفية'],
  ['ink', 'لون النص', 'النصوص الأساسية'],
  ['paper', 'لون الخلفية', 'خلفية الصفحات'],
  ['dark', 'اللون الداكن', 'الشريط العلوي والتذييل والأزرار الرئيسية'],
  ['themeColor', 'لون شريط المتصفح (موبايل)', 'يظهر في متصفح الهاتف'],
];

export function ThemeEditor({ jsonText, onChange, disabled }: EditorProps) {
  const { value, invalid, set } = useValue(jsonText, onChange);
  if (invalid) return <Invalid />;
  const color = (key: string, fallback: string) => (typeof value[key] === 'string' && HEX.test(value[key]) ? value[key] : fallback);
  const accent = color('accent', '#b58a63'), ink = color('ink', '#171916'), paper = color('paper', '#fbfaf7'), dark = color('dark', '#191c18');
  return <div className="editor-stack">
    <div className="editor-block">
      <b>قوالب جاهزة</b>
      <div className="preset-row">{PRESETS.map((p) => <button type="button" key={p.name} className="preset-chip" disabled={disabled} onClick={() => set({ accent: p.accent, ink: p.ink, paper: p.paper, dark: p.dark, themeColor: p.dark })}>
        <span className="swatches"><i style={{ background: p.accent }} /><i style={{ background: p.ink }} /><i style={{ background: p.paper }} /><i style={{ background: p.dark }} /></span>{p.name}</button>)}</div>
    </div>
    <div className="editor-block">
      <b>الألوان</b>
      <div className="color-grid">{COLOR_FIELDS.map(([key, label, hint]) => {
        const current = typeof value[key] === 'string' ? value[key] : '';
        const bad = current !== '' && !HEX.test(current);
        return <label key={key} className="color-field"><span>{label}<small>{hint}</small></span>
          <span className="color-inputs"><input type="color" disabled={disabled} value={HEX.test(current) ? current : '#000000'} onChange={(e) => set({ [key]: e.target.value })} aria-label={label} />
            <input dir="ltr" disabled={disabled} value={current} placeholder="#RRGGBB" aria-invalid={bad} onChange={(e) => set({ [key]: e.target.value.trim() })} /></span>
          {bad && <em className="field-error">صيغة غير صحيحة — استخدم 6 خانات مثل #b58a63</em>}</label>;
      })}</div>
    </div>
    <div className="editor-block">
      <b>معاينة مباشرة</b>
      <div className="theme-preview" style={{ background: paper, color: ink }}>
        <div className="tp-top" style={{ background: dark, color: paper }}>شريط إعلاني · شحن لكل المحافظات</div>
        <div className="tp-body"><h4>مقاسات كبيرة بقصّة مريحة</h4><p>تيشيرت قطن · 2XL إلى 8XL</p>
          <span className="tp-btn" style={{ background: dark, color: paper }}>تسوق الآن</span><span className="tp-btn" style={{ border: `1px solid ${accent}`, color: accent }}>دليل المقاسات</span></div>
      </div>
    </div>
  </div>;
}

/* ---------------------------------------------------------------- SEO */
export function SeoEditor({ jsonText, onChange, disabled }: EditorProps) {
  const { value, invalid, set } = useValue(jsonText, onChange);
  if (invalid) return <Invalid />;
  const title = String(value.siteTitle || ''), desc = String(value.description || '');
  const counter = (n: number, max: number) => <small className={n > max ? 'counter over' : 'counter'}>{n} / {max}</small>;
  return <div className="editor-stack">
    <div className="editor-block"><label className="field-col"><span>عنوان الموقع في Google {counter(title.length, 70)}</span>
      <input disabled={disabled} value={title} onChange={(e) => set({ siteTitle: e.target.value })} /></label>
      <label className="field-col"><span>الوصف {counter(desc.length, 170)}</span>
        <textarea rows={3} disabled={disabled} value={desc} onChange={(e) => set({ description: e.target.value })} /></label>
      <label className="field-col"><span>رابط صورة المشاركة (Open Graph) — HTTPS</span>
        <input dir="ltr" disabled={disabled} value={String(value.ogImageUrl || '')} placeholder="https://…" onChange={(e) => set({ ogImageUrl: e.target.value.trim() })} /></label>
      <label className="field-col"><span>حساب X (Twitter)</span>
        <input dir="ltr" disabled={disabled} value={String(value.twitterHandle || '')} placeholder="@biggest" onChange={(e) => set({ twitterHandle: e.target.value.trim() })} /></label></div>
    <div className="editor-block"><b>معاينة نتيجة Google</b>
      <div className="serp"><small dir="ltr">biggest.example › </small><h4>{title || 'عنوان الموقع'}</h4><p>{desc || 'وصف الموقع يظهر هنا.'}</p></div></div>
  </div>;
}

/* ---------------------------------------------------------------- Navigation */
type Link = { label: string; href: string; group?: string };
function LinkList({ title, items, onChange, disabled, withGroup }: { title: string; items: Link[]; onChange: (next: Link[]) => void; disabled: boolean; withGroup?: boolean }) {
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= items.length) return; const next = [...items]; [next[i], next[j]] = [next[j], next[i]]; onChange(next); };
  const patch = (i: number, p: Partial<Link>) => onChange(items.map((x, k) => (k === i ? { ...x, ...p } : x)));
  return <div className="editor-block"><div className="block-head"><b>{title}</b>
    <button type="button" className="secondary-action" disabled={disabled} onClick={() => onChange([...items, withGroup ? { label: '', href: '/', group: 'shop' } : { label: '', href: '/' }])}>+ إضافة رابط</button></div>
    {items.length === 0 && <p className="form-hint">لا توجد روابط.</p>}
    {items.map((item, i) => <div className="link-row" key={i}>
      <input disabled={disabled} value={item.label} placeholder="النص" onChange={(e) => patch(i, { label: e.target.value })} aria-label="نص الرابط" />
      <input dir="ltr" disabled={disabled} value={item.href} placeholder="/shop" onChange={(e) => patch(i, { href: e.target.value.trim() })} aria-label="الوجهة" aria-invalid={!(item.href.startsWith('/') && !item.href.startsWith('//'))} />
      {withGroup && <select disabled={disabled} value={item.group || 'shop'} onChange={(e) => patch(i, { group: e.target.value })} aria-label="المجموعة"><option value="shop">التسوق</option><option value="service">الخدمة</option><option value="brand">البراند</option></select>}
      <span className="row-actions"><button type="button" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label="أعلى">↑</button>
        <button type="button" disabled={disabled || i === items.length - 1} onClick={() => move(i, 1)} aria-label="أسفل">↓</button>
        <button type="button" disabled={disabled} onClick={() => onChange(items.filter((_, k) => k !== i))} aria-label="حذف">✕</button></span>
    </div>)}
  </div>;
}
export function NavigationEditor({ jsonText, onChange, disabled }: EditorProps) {
  const { value, invalid, set } = useValue(jsonText, onChange);
  if (invalid) return <Invalid />;
  return <div className="editor-stack">
    <p className="form-hint">الروابط الداخلية فقط وتبدأ بـ / (مثل /shop). الترتيب هنا هو ترتيب الظهور في المتجر.</p>
    <LinkList title="القائمة الرئيسية" items={Array.isArray(value.links) ? value.links : []} disabled={disabled} onChange={(links) => set({ links })} />
    <LinkList title="روابط التذييل" items={Array.isArray(value.footerLinks) ? value.footerLinks : []} disabled={disabled} withGroup onChange={(footerLinks) => set({ footerLinks })} />
  </div>;
}

/* ---------------------------------------------------------------- Size guide */
export function SizeGuideEditor({ jsonText, onChange, disabled }: EditorProps) {
  const { value, invalid, set } = useValue(jsonText, onChange);
  // The column name is asked for in the console's own dialog: a browser prompt cannot refuse a name that is empty once
  // the spaces are stripped, and on a phone it is a strip at the top of the screen that is easy to lose.
  const [addingColumn, setAddingColumn] = useState(false);
  if (invalid) return <Invalid />;
  const rows: Array<Record<string, string | number>> = Array.isArray(value.rows) ? value.rows : [];
  const columns = [...new Set(['size', ...rows.flatMap((r) => Object.keys(r))])];
  const setCell = (i: number, key: string, v: string) => set({ rows: rows.map((r, k) => (k === i ? { ...r, [key]: v } : r)) });
  const addColumn = (name: string) => { const key = name.trim().replace(/\s+/g, '_').slice(0, 30); if (!key) return; set({ rows: (rows.length ? rows : [{ size: '' }]).map((r) => ({ ...r, [key]: r[key] ?? '' })) }); };
  const removeColumn = (key: string) => { if (key === 'size') return; set({ rows: rows.map((r) => { const { [key]: _drop, ...rest } = r; return rest; }) }); };
  return <>
  {addingColumn && <PromptModal title="عمود جديد في جدول المقاسات" label="اسم العمود" hint="مثال: chest أو length. المسافات بتتحول لـ _ والاسم بيظهر في رأس العمود للعميل." minLength={1} maxLength={30} confirmLabel="إضافة العمود" onCancel={() => setAddingColumn(false)} onSubmit={(name) => { setAddingColumn(false); addColumn(name); }} />}
  <div className="editor-stack">
    <div className="editor-block"><label className="field-col"><span>وحدة القياس</span><input disabled={disabled} value={String(value.unit || 'cm')} onChange={(e) => set({ unit: e.target.value })} /></label>
      <label className="field-col"><span>طريقة القياس وملاحظات للعميل</span><textarea rows={3} disabled={disabled} value={String(value.note || '')} onChange={(e) => set({ note: e.target.value })} /></label></div>
    <div className="editor-block"><div className="block-head"><b>جدول المقاسات</b>
      <span className="row-actions"><button type="button" className="secondary-action" disabled={disabled} onClick={() => setAddingColumn(true)}>+ عمود</button>
        <button type="button" className="secondary-action" disabled={disabled} onClick={() => set({ rows: [...rows, Object.fromEntries(columns.map((c) => [c, '']))] })}>+ صف</button></span></div>
      <p className="form-hint">أدخل قياسات حقيقية أُخذت من عينات القطع فقط.</p>
      <div className="table-scroll"><table className="pro-table"><thead><tr>{columns.map((c) => <th key={c}>{c}{c !== 'size' && !disabled && <button type="button" className="mini-x" onClick={() => removeColumn(c)} aria-label={`حذف ${c}`}>✕</button>}</th>)}<th /></tr></thead>
        <tbody>{rows.length ? rows.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c}><input dir="ltr" disabled={disabled} value={String(r[c] ?? '')} onChange={(e) => setCell(i, c, e.target.value)} aria-label={`${c} ${i + 1}`} /></td>)}
          <td><button type="button" disabled={disabled} className="mini-x" onClick={() => set({ rows: rows.filter((_, k) => k !== i) })} aria-label="حذف الصف">✕</button></td></tr>)
          : <tr><td colSpan={columns.length + 1}>لا توجد صفوف بعد.</td></tr>}</tbody></table></div></div>
  </div>
  </>;
}

/* ---------------------------------------------------------------- Marketing */
export function MarketingEditor({ jsonText, onChange, disabled }: EditorProps) {
  const { value, invalid, set } = useValue(jsonText, onChange);
  if (invalid) return <Invalid />;
  const pixel = String(value.metaPixelId || '');
  const verify = String(value.googleSiteVerification || '');
  return <div className="editor-stack"><div className="editor-block">
    <label className="field-col"><span>معرّف Meta Pixel (أرقام فقط)</span>
      <input dir="ltr" inputMode="numeric" disabled={disabled} value={pixel} placeholder="1234567890123456" aria-invalid={pixel !== '' && !/^\d{8,20}$/.test(pixel)} onChange={(e) => set({ metaPixelId: e.target.value.trim() })} />
      {pixel !== '' && !/^\d{8,20}$/.test(pixel) && <em className="field-error">يجب أن يكون من 8 إلى 20 رقمًا.</em>}</label>
    <label className="field-col"><span>كود التحقق من Google Search Console</span>
      <input dir="ltr" disabled={disabled} value={verify} placeholder="الصق قيمة content فقط" aria-invalid={verify !== '' && !/^[A-Za-z0-9_-]{10,100}$/.test(verify)} onChange={(e) => set({ googleSiteVerification: e.target.value.trim() })} />
      {verify !== '' && !/^[A-Za-z0-9_-]{10,100}$/.test(verify) && <em className="field-error">الصق قيمة content فقط وليس وسم meta كاملًا.</em>}</label>
    <p className="form-hint">اترك الحقلين فارغين لإيقاف التتبع. لا يُحمَّل أي سكربت تتبع بدون معرّف صحيح.</p>
  </div></div>;
}
