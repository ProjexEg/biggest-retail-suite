'use client';

// Server-searched product-variant picker. Replaces <select> lists that were pre-loaded with `.limit(1000)` and therefore could not reach
// variant #1001+ of a 20,000-variant catalogue. Search runs in the database (SKU, barcode, model name/code) and results are paged on demand.
// A barcode scanner (keyboard wedge) can type a code and press Enter: an exact SKU / barcode match is selected immediately.

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { safeSearch } from '../lib/table-utils';

export const DbContext = createContext<{ db: any; companyId: string } | null>(null);
/** Whether the panel is loading: a table reads it to show the skeleton instead of an empty list. */
export const BusyContext = createContext<boolean>(false);

type VariantRow = { id: string; model_id?: string; sku: string; size?: string; color_name?: string; barcode?: string | null; models?: { name?: string; code?: string } | null };
const PAGE = 20;
const SELECT = 'id,model_id,sku,size,color_name,barcode,models!inner(name,code,company_id)';
export const variantLabel = (v: VariantRow) => [v.sku, v.models?.name || v.models?.code, v.size, v.color_name].filter(Boolean).join(' · ');

export async function searchVariants(db: any, companyId: string, term: string, from: number, size = PAGE): Promise<{ rows: VariantRow[]; more: boolean }> {
  const q = safeSearch(term);
  const base = () => db.from('variants').select(SELECT).eq('active', true).eq('models.company_id', companyId);
  const take = size + 1;
  if (!q) {
    const { data, error } = await base().order('sku').order('id').range(from, from + take - 1);
    if (error) throw new Error(error.message);
    return { rows: (data || []).slice(0, size), more: (data || []).length > size };
  }
  // The models whose name or code matches are resolved first, and the variants are then read by ONE ordered query.
  // Two parallel queries merged per page could not page: each one's offset started somewhere else in its own result,
  // so a row could appear on two pages or fall between them. One ordered list means an offset means the same thing
  // to the screen and to the database.
  // The ids go into the URL of the variant query, so the list is capped where the console caps it elsewhere (200): a
  // thousand UUIDs is a 37 KB query string that the API refuses, and a refused search reads as «مفيش نتائج» on a
  // catalogue that has them. A term matching more models than that still matches on SKU and barcode.
  const MODEL_CAP = 200;
  const { data: models, error: modelError } = await db.from('models').select('id').eq('company_id', companyId)
    .or(`name.ilike.%${q}%,code.ilike.%${q}%`).limit(MODEL_CAP);
  if (modelError) throw new Error(modelError.message);
  const modelIds = ((models || []) as { id: string }[]).map((row) => row.id);
  const filter = [`sku.ilike.%${q}%`, `barcode.ilike.%${q}%`].concat(modelIds.length ? [`model_id.in.(${modelIds.join(',')})`] : []).join(',');
  const { data, error } = await base().or(filter).order('sku').order('id').range(from, from + take - 1);
  if (error) throw new Error(error.message);
  const found = (data || []) as VariantRow[];
  return { rows: found.slice(0, size), more: found.length > size };
}

export default function VariantPicker({ value, onChange, placeholder = 'ابحث بالـ SKU أو الباركود أو اسم الموديل', autoFocus = false }: { value: string; onChange: (id: string, row?: VariantRow) => void; placeholder?: string; autoFocus?: boolean }) {
  const ctx = useContext(DbContext);
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  const [rows, setRows] = useState<VariantRow[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<VariantRow | null>(null);
  const req = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { const t = window.setTimeout(() => setDebounced(term), 300); return () => window.clearTimeout(t); }, [term]);
  useEffect(() => {
    if (!open || !ctx?.db) return;
    const id = ++req.current;
    // Nothing is listed before a search: the catalogue is far too big to open a full list on a phone.
    if (!debounced.trim()) { setRows([]); setMore(false); setLoading(false); setError(''); return; }
    setLoading(true); setError('');
    searchVariants(ctx.db, ctx.companyId, debounced, 0)
      .then((r) => { if (id === req.current) { setRows(r.rows); setMore(r.more); } })
      .catch((e) => { if (id === req.current) { setError(e.message || 'تعذر البحث'); setRows([]); } })
      .finally(() => { if (id === req.current) setLoading(false); });
  }, [open, debounced, ctx]);
  useEffect(() => { if (!value) setChosen(null); }, [value]);
  // Closing the results leaves no search behind: the next attempt used to open on the previous code (a scanned
  // barcode, a half-typed sku) and found nothing, which reads as «البحث مش شغال» rather than «الحقل فيه نص قديم».
  useEffect(() => { if (!open) { setTerm(''); setRows([]); setMore(false); setError(''); } }, [open]);
  // A form can carry a chosen item from somewhere else - a transfer started from the availability card, or a dialog
  // reopened on the same selection. The id alone used to be printed in the field, which is not something a person can
  // read. The label is looked up once instead, and until it arrives the field says what it is doing.
  const [resolving, setResolving] = useState(false);
  useEffect(() => {
    if (!value || chosen || !ctx?.db) return;
    let alive = true;
    setResolving(true);
    ctx.db.from('variants').select(SELECT).eq('id', value).maybeSingle()
      .then(({ data }: any) => { if (alive && data) setChosen(data as VariantRow); })
      .finally(() => { if (alive) setResolving(false); });
    return () => { alive = false; };
  }, [value, chosen, ctx]);
  // The results panel closes when the person is done with it: a click anywhere outside, or Escape, or leaving the
  // field. Without this it stayed open over the page after the search was finished with.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  async function loadMore() {
    if (!ctx?.db) return;
    const id = ++req.current; setLoading(true);
    try { const r = await searchVariants(ctx.db, ctx.companyId, debounced, rows.length); if (id === req.current) { setRows((p) => [...p, ...r.rows.filter((x) => !p.some((y) => y.id === x.id))]); setMore(r.more); } }
    catch (e: any) { setError(e.message || 'تعذر تحميل المزيد'); }
    finally { if (id === req.current) setLoading(false); }
  }
  function pick(row: VariantRow) { setChosen(row); onChange(row.id, row); setOpen(false); setTerm(''); }
  async function onEnter() {
    const code = term.trim(); if (!code || !ctx?.db) return;
    const { data } = await ctx.db.from('variants').select(SELECT).eq('active', true).eq('models.company_id', ctx.companyId).or(`barcode.eq.${safeSearch(code)},sku.eq.${safeSearch(code)}`).limit(2);
    if (data?.length === 1) pick(data[0]);
  }

  return (
    <div className="variant-picker" ref={box} style={{ position: 'relative' }}>
      {chosen || value ? (
        <div className="variant-picked" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span dir="auto" style={{ flex: 1 }}>{chosen ? variantLabel(chosen) : (resolving ? 'جارٍ تحديد الصنف…' : value)}</span>
          <button type="button" className="table-action" onClick={() => { setChosen(null); onChange(''); }} aria-label="تغيير الصنف"><X size={13} /></button>
        </div>
      ) : (
        <>
          <label className="table-search"><Search size={14} />
            <input value={term} placeholder={placeholder} aria-label="بحث عن صنف" dir="auto" autoComplete="off" autoFocus={autoFocus}
              onFocus={() => setOpen(true)} onChange={(e) => { setTerm(e.target.value); setOpen(true); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void onEnter(); } if (e.key === 'Escape') setOpen(false); }} />
          </label>
          {open && (
            <div className="variant-results" role="listbox" style={{ position: 'absolute', insetInline: 0, top: '100%', zIndex: 40, maxHeight: 260, overflow: 'auto', background: '#fff', border: '1px solid #e1e7e1', borderRadius: 8, boxShadow: '0 8px 24px #0002' }}>
              {error && <div className="inline-error" role="alert">{error}</div>}
              {rows.map((r) => <button type="button" role="option" key={r.id} className="table-action" style={{ display: 'block', width: '100%', textAlign: 'start', borderRadius: 0 }} onClick={() => pick(r)}><span dir="auto">{variantLabel(r)}</span></button>)}
              {!loading && !error && !debounced.trim() && <div className="empty-row"><small>اكتب كود الصنف أو اسم الموديل لعرض النتائج</small></div>}
              {!loading && !error && !!debounced.trim() && rows.length === 0 && <div className="empty-row"><small>لا توجد أصناف مطابقة</small></div>}
              {loading && <div className="loading-line"><span />جارٍ البحث…</div>}
              {more && !loading && <button type="button" className="table-action w-full" onClick={() => void loadMore()}>تحميل المزيد</button>}
              <button type="button" className="table-action w-full" onClick={() => setOpen(false)}>إغلاق</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
