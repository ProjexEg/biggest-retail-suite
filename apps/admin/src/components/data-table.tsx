'use client';

// One table for the whole admin: server-side pagination / search / filters / sorting (PostgREST range + count),
// selectable rows with bulk actions, CSV export of the filtered result, and explicit loading / empty / error states.
// On phones the same table renders as stacked cards (see .srv-table in globals.css).

import { Fragment, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Download, RefreshCw, Search, X } from 'lucide-react';
import { cairoNextDay, cairoStartOfDay, csvCell, pageWindow, safeSearch } from '../lib/table-utils';
import { buildXlsx, exportCell, type Cell } from '../lib/xlsx';
import { friendlyDbError } from '../lib/errors';
import { fmt } from '@/lib/format';
import { parseDay, toDisplay } from '@/lib/dates';


export function DateFilterInput({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  const [text, setText] = useState(value ? toDisplay(value) : '');
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(value ? toDisplay(value) : ''); setBad(false); }, [value]);
  const commit = (raw: string) => {
    const t = raw.trim();
    if (!t) { setBad(false); onChange(''); return; }
    const iso = parseDay(t);
    if (!iso) { setBad(true); return; }
    setBad(false); onChange(iso);
  };
  return <>
    <input type="text" inputMode="numeric" dir="ltr" placeholder="يوم/شهر/سنة" aria-label={label}
      value={text} aria-invalid={bad || undefined}
      onChange={(e) => { setText(e.target.value); if (bad) setBad(false); }}
      onBlur={() => commit(text)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(text); } }} />
    {bad && <small className="date-hint" role="alert">اكتب التاريخ يوم/شهر/سنة — مثال 09/12/2026</small>}
  </>;
}

export type Col<T = any> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** database column to sort by; omit for non-sortable columns */
  sort?: string;
  /** plain-text value used for CSV export; columns without it are skipped */
  exportValue?: (row: T) => string | number | null | undefined;
  /** shown in the CSV but not as a column, for facts that moved into the row expander */
  exportOnly?: boolean;
  /** keep the cell on one line (dates, amounts) instead of letting the column squeeze it */
  nowrap?: boolean;
};

export type FilterDef = {
  key: string;
  label: string;
  kind: 'select' | 'text' | 'date_from' | 'date_to';
  column: string;
  options?: { value: string; label: string }[];
  /** custom server-side condition for this filter (e.g. status = valid_until in the future); receives the PostgREST query builder */
  apply?: (query: any, value: string) => any;
};

export type BulkAction<T = any> = { label: string; run: (rows: T[]) => Promise<void> | void; danger?: boolean };

type Props<T> = {
  db: any;
  table: string;
  select: string;
  columns: Col<T>[];
  /** fixed server-side conditions, e.g. [['company_id','eq',id]] */
  base?: [string, 'eq' | 'neq' | 'is' | 'gte' | 'lte' | 'in' | 'or', unknown][];
  filters?: FilterDef[];
  /** own-table text columns searched with ilike */
  searchColumns?: string[];
  /** search columns of an `!inner` embedded relation instead (e.g. employee name); PostgREST cannot OR own and embedded columns in one filter */
  searchRelation?: { table: string; columns: string[] };
  // Some screens have to search across a relation two levels away (stock -> variants -> models), which
  // PostgREST cannot express as one OR. For those the screen resolves the matching parent ids itself and
  // the table filters on them; everything else keeps the plain relation search above.
  resolveSearchIds?: (term: string) => Promise<string[]>;
  searchIdColumn?: string;
  searchPlaceholder?: string;
  defaultSort: { column: string; asc: boolean };
  pageSizes?: number[];
  rowKey?: (row: T) => string;
  onRowClick?: (row: T) => void;
  refreshKey?: number;
  emptyTitle?: string;
  /** False while the filters this table depends on are still loading. The table then shows «جارٍ التحميل…» and asks
   * nothing, instead of running a query whose scope is not known yet and rendering its empty answer as «لا توجد أرصدة». */
  ready?: boolean;
  emptyHint?: string;
  exportName?: string;
  canExport?: boolean;
  bulkActions?: BulkAction<T>[];
  toolbar?: ReactNode;
  rowClassName?: (row: T) => string | undefined;
  /** unique columns appended to ORDER BY so equal sort values never lose or repeat rows across pages (default ['id']) */
  tieBreakers?: string[];
  /** secondary facts for a row, revealed by its own expander so the visible columns stay narrow */
  detail?: (row: T) => ReactNode;
  /** column kept for CSV export but not shown in the table (nothing is lost from the export) */
};

export { pageWindow };

// One answer per question, shared between mounts. Panels are loaded lazily, and a panel that mounts twice in quick
// succession (the fallback, then the real component) asked the database the same question twice: الموافقات asked for
// permission_grants twice and الموظفون asked for profiles twice, both with identical queries. The second mount now reads
// what the first already fetched. The window is short on purpose: a revisit a few seconds later is a real request, and a
// refresh, a filter change, a page change or a panel's own refreshKey all produce a different key and fetch.
const RECENT_MS = 8000;
// Kept on the window, not in the module: the panels are separate lazy chunks and a table module can be bundled into
// more than one of them, so a module-level map was only shared inside one copy and the second copy still asked again.
const queryStore: { recent: Map<string, { at: number; rows: any[]; total: number }>; inFlight: Map<string, Promise<{ rows: any[]; total: number }>> } =
  ((globalThis as any).__biggestQueryStore ||= { recent: new Map(), inFlight: new Map() });
const recentResults = queryStore.recent;
const inFlight = queryStore.inFlight;
/** Remember one answer for the few seconds it is useful, and drop the ones that have aged out: the map otherwise kept
 *  every query the console ever ran for the life of the tab, rows and all. */
const rememberResult = (key: string, value: { at: number; rows: any[]; total: number }) => {
  const now = Date.now();
  for (const [stale, entry] of recentResults) if (now - entry.at > RECENT_MS) recentResults.delete(stale);
  recentResults.set(key, value);
};

export default function ServerTable<T extends Record<string, any>>(props: Props<T>) {
  const {
    db, table, select, columns, base = [], filters = [], searchColumns = [], searchRelation, resolveSearchIds, searchIdColumn, searchPlaceholder = 'بحث…', defaultSort,
    pageSizes = [10, 25, 50, 100], rowKey, onRowClick, refreshKey = 0, emptyTitle = 'لا توجد سجلات مطابقة', ready = true,
    emptyHint = 'غيّر البحث أو الفلاتر، أو أضف أول سجل.', exportName = 'export', canExport = false, bulkActions = [], toolbar, rowClassName, tieBreakers = ['id'], detail,
  } = props;

  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(pageSizes[1] ?? pageSizes[0]);
  // On a phone a 25-row table becomes 25 stacked cards (15,000px of scroll), so start at the smallest page.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia('(max-width: 800px)').matches) return;
    const smallest = pageSizes[0] ?? 10;
    setPageSize(current => (current > smallest ? smallest : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [sort, setSort] = useState(defaultSort);
  const [loading, setLoading] = useState(true);
  // A slow query should say it is still working, not look frozen on a spinner.
  const [slowLoad, setSlowLoad] = useState(false);
  useEffect(() => {
    if (!loading) { setSlowLoad(false); return; }
    const timer = setTimeout(() => setSlowLoad(true), 4000);
    return () => clearTimeout(timer);
  }, [loading]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Record<string, T>>({});
  const [openDetail, setOpenDetail] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [reload, setReload] = useState(0);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [warning, setWarning] = useState('');
  const requestId = useRef(0);
  const baseKey = JSON.stringify(base);
  // filters / searchColumns / tieBreakers are usually inline literals: key them by value so a parent
  // re-render cannot rebuild the query and restart the request forever (which leaves the table loading).
  const filtersKey = JSON.stringify(filters);
  const searchKey = JSON.stringify(searchColumns);
  const tieKey = JSON.stringify(tieBreakers);
  // searchRelation is an inline object literal too: key it by value and rebuild it, otherwise the
  // callback identity changes on every render and the table refetches itself in a loop (the stock
  // screen issued the same six-second query six times for one open).
  const relationKey = JSON.stringify(searchRelation || null);
  const relation = useMemo(() => (searchRelation ? { table: searchRelation.table, columns: searchRelation.columns } : undefined), [relationKey]);
  const [resolved, setResolved] = useState<{ term: string; ids: string[] } | null>(null);
  const hasResolver = typeof resolveSearchIds === 'function';
  useEffect(() => {
    if (!hasResolver || !debounced) { setResolved(null); return; }
    let cancelled = false;
    resolveSearchIds!(debounced).then((ids) => { if (!cancelled) setResolved({ term: debounced, ids }); }).catch(() => { if (!cancelled) setResolved({ term: debounced, ids: [] }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, hasResolver]);

  useEffect(() => { const t = window.setTimeout(() => setDebounced(safeSearch(search)), 300); return () => window.clearTimeout(t); }, [search]);
  useEffect(() => { setPage(1); }, [debounced, values, sort, pageSize, baseKey, table]);
  // a selection belongs to the result set it was made in: never carry it over to a different search / filter / sort
  useEffect(() => { setSelected({}); setOpenDetail(null); }, [debounced, values, baseKey, table]);

  const build = useCallback((withCount: boolean) => {
    let q = db.from(table).select(select, withCount ? { count: 'exact' } : undefined);
    // `or` takes one filter string instead of a column and a value: PostgREST reads it as "either side matches",
    // which is how a transfer is scoped to the branch it leaves or the branch it arrives at.
    for (const [column, op, value] of base) q = op === 'or' ? (q as any).or(String(value)) : (q as any)[op](column, value);
    for (const f of filters) {
      const v = values[f.key];
      if (!v) continue;
      if (f.apply) q = f.apply(q, v);
      else if (f.kind === 'select') q = q.eq(f.column, v);
      else if (f.kind === 'text') q = q.ilike(f.column, `%${safeSearch(v)}%`);
      else if (f.kind === 'date_from') q = q.gte(f.column, cairoStartOfDay(v));
      else if (f.kind === 'date_to') q = q.lt(f.column, cairoNextDay(v));
    }
    if (debounced && hasResolver && searchIdColumn && resolved && resolved.term === debounced) {
      // an empty match list must still return nothing, not everything
      q = q.in(searchIdColumn, resolved.ids.length ? resolved.ids : ['00000000-0000-0000-0000-000000000000']);
    } else if (debounced && hasResolver && searchIdColumn) {
      // the resolver has not answered for this term yet: show nothing rather than the unfiltered table
      q = q.in(searchIdColumn, ['00000000-0000-0000-0000-000000000000']);
    } else if (debounced && relation) q = q.or(relation.columns.map((c) => `${c}.ilike.%${debounced}%`).join(','), { referencedTable: relation.table });
    else if (debounced && searchColumns.length) q = q.or(searchColumns.map((c) => `${c}.ilike.%${debounced}%`).join(','));
    q = q.order(sort.column, { ascending: sort.asc });
    for (const column of tieBreakers) if (column !== sort.column) q = q.order(column, { ascending: true });
    return q;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, table, select, baseKey, values, debounced, sort, filtersKey, searchKey, relationKey, relation, tieKey, resolved]);

  // One open, one request. The table was firing the identical query twice on mount (a second effect pass with the same
  // table, filters, sort and page), which showed up as every list in the console costing two round trips instead of one.
  const lastQuery = useRef('');
  useEffect(() => {
    // No client yet is not "no rows": the console builds its client a moment after mount, and saying «لا توجد أرصدة»
    // in that gap is the same lie as asking a question whose scope is not known. Keep saying it is loading.
    if (!db) { setLoading(true); return; }
    // The scope of the query is not known yet: wait, and keep saying so. Running it here is what made a stock keeper's
    // screen announce «لا توجد أرصدة» for six seconds and then fill in.
    if (!ready) { setLoading(true); return; }
    // The resolved ids belong in the key: a search that resolves to variant ids first answers after the table has already
    // asked its question, and without them here the answer was thrown away as a duplicate query - so typing a SKU alone
    // showed an empty table until some other field changed and made the key different.
    const resolvedKey = resolved ? `${resolved.term}:${resolved.ids.length}` : '';
    const queryKey = [table, select, baseKey, JSON.stringify(values), debounced, JSON.stringify(sort), page, pageSize, reload, refreshKey, resolvedKey].join('|');
    if (lastQuery.current === queryKey) return;
    lastQuery.current = queryKey;
    const id = ++requestId.current;
    setLoading(true); setError('');
    const from = (page - 1) * pageSize;
    const cached = recentResults.get(queryKey);
    if (cached && Date.now() - cached.at < RECENT_MS) {
      setRows(cached.rows as T[]); setTotal(cached.total); setLoading(false);
      return;
    }
    (async () => {
      try {
        let job = inFlight.get(queryKey);
        if (!job) {
          job = (async () => {
            const res: any = await build(true).range(from, from + pageSize - 1);
            if (res.error) throw new Error(res.error.message || 'تعذر تحميل البيانات');
            return { rows: (res.data || []) as any[], total: res.count ?? 0 };
          })();
          inFlight.set(queryKey, job);
          job.catch(() => undefined).then(() => inFlight.delete(queryKey));
        }
        const out = await job;
        if (id !== requestId.current) return; // a newer request owns the screen now
        // the page no longer exists (e.g. its last row was deleted): go back to the last valid page and let that request render
        const pageCount = Math.max(1, Math.ceil(out.total / pageSize));
        if (page > pageCount) { setTotal(out.total); setPage(pageCount); return; }
        rememberResult(queryKey, { at: Date.now(), rows: out.rows, total: out.total });
        setRows(out.rows as T[]); setTotal(out.total);
      } catch (e: any) {
        if (id !== requestId.current) return;
        setError(friendlyDbError(e?.message)); setRows([]); setTotal(0);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    })();
  }, [db, build, page, pageSize, refreshKey, reload, ready]);

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const keyOf = useCallback((row: T) => (rowKey ? rowKey(row) : String(row.id)), [rowKey]);
  const selectedRows = useMemo(() => Object.values(selected), [selected]);
  const allOnPage = rows.length > 0 && rows.every((r) => selected[keyOf(r)]);
  const activeFilters = Object.values(values).some(Boolean) || !!search;

  const toggleAll = () => setSelected((prev) => {
    const next = { ...prev };
    if (allOnPage) rows.forEach((r) => delete next[keyOf(r)]); else rows.forEach((r) => { next[keyOf(r)] = r; });
    return next;
  });
  const toggleOne = (row: T) => setSelected((prev) => { const next = { ...prev }; const k = keyOf(row); if (next[k]) delete next[k]; else next[k] = row; return next; });

  async function exportCsv() {
    setExporting(true); setWarning('');
    try {
      const exportable = columns.filter((c) => c.exportValue);
      const lines = [exportable.map((c) => csvCell(c.header)).join(',')];
      const chunk = 1000; const ceiling = 500_000; // PostgREST returns at most 1000 rows per request; we read every page of the SAME filtered query
      let exported = 0;
      for (let from = 0; ; from += chunk) {
        if (from >= ceiling) throw new Error(`النتائج أكبر من ${fmt(ceiling)} سجل. ضيّق الفلاتر (مثلًا بالتاريخ) ثم صدّر على أجزاء.`);
        const res: any = await build(false).range(from, from + chunk - 1);
        if (res.error) throw new Error(res.error.message);
        const batch: T[] = res.data || [];
        for (const row of batch) lines.push(exportable.map((c) => csvCell(c.exportValue!(row))).join(','));
        exported += batch.length;
        if (batch.length < chunk) break;
      }
      if (exported !== total) setWarning(`تم تصدير ${fmt(exported)} سجل بينما العدد المعروض ${fmt(total)}؛ تغيّرت البيانات أثناء التصدير. أعد التصدير للتأكد.`);
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `${exportName}-${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) { setError(friendlyDbError(e?.message)); } finally { setExporting(false); }
  }

  // The CSV stays for anyone who wants it; this one is for the shop that opens the file in Excel on an Arabic
  // Windows, where a comma file can land in a single column. Same rows, same columns, real cell types.
  async function exportXlsx() {
    setExporting(true); setWarning('');
    try {
      const exportable = columns.filter((c) => c.exportValue);
      const out: Cell[][] = [];
      const chunk = 1000; const ceiling = 500_000;
      for (let from = 0; ; from += chunk) {
        if (from >= ceiling) throw new Error(`النتائج أكبر من ${fmt(ceiling)} سجل. ضيّق الفلاتر (مثلًا بالتاريخ) ثم صدّر على أجزاء.`);
        const res: any = await build(false).range(from, from + chunk - 1);
        if (res.error) throw new Error(res.error.message);
        const batch: T[] = res.data || [];
        for (const row of batch) out.push(exportable.map((c) => exportCell(c.exportValue!(row))));
        if (batch.length < chunk) break;
      }
      const blob = buildXlsx(exportable.map((c) => c.header), out, exportName);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `${exportName}-${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) { setError(friendlyDbError(e?.message)); } finally { setExporting(false); }
  }

  async function runBulk(action: BulkAction<T>) {
    const targets = selectedRows;
    if (!targets.length || bulkRunning) return;
    if (action.danger && !window.confirm(`سيتم تنفيذ «${action.label}» على ${fmt(targets.length)} سجل. هل أنت متأكد؟`)) return;
    setBulkRunning(true);
    try { await action.run(targets); setSelected({}); setReload((n) => n + 1); }
    catch (e: any) { setError(friendlyDbError(e?.message)); }
    finally { setBulkRunning(false); }
  }

  // columns kept only for the CSV never render a cell, so the visible ones are derived here
  const shown = columns.filter((c) => !c.exportOnly);
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);

  return (
    <div className="srv-table-wrap">
      <div className="srv-toolbar">
        {(searchColumns.length > 0 || !!searchRelation || hasResolver) && (
          <label className="table-search"><Search size={14} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={searchPlaceholder} aria-label="بحث" />
            {search && <button type="button" className="srv-clear" onClick={() => setSearch('')} aria-label="مسح البحث"><X size={13} /></button>}
          </label>
        )}
        {filters.length > 0 && <span className="srv-filter-caption">تصفية القائمة</span>}
        {filters.map((f) => (
          <label key={f.key} className="srv-filter"><span>{f.label}</span>
            {f.kind === 'select' ? (
              <select value={values[f.key] || ''} onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))}>
                <option value="">الكل</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.kind === 'text' ? (
              <input type="text" aria-label={f.label} value={values[f.key] || ''} onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))} />
            ) : (
              <DateFilterInput label={f.label} value={values[f.key] || ''} onChange={(iso) => setValues((p) => ({ ...p, [f.key]: iso }))} />
            )}
          </label>
        ))}
        {activeFilters && <button type="button" className="secondary-action srv-reset" onClick={() => { setValues({}); setSearch(''); }}>إعادة ضبط الفلاتر</button>}
        <span className="srv-spacer" />
        {toolbar}
      </div>

      {/* Refresh and the exports act on the table, not on the filters, so they sit on the table's own bar. In the
          filter row they read as two more filters, which is what the sweep flagged on the invoices screen. */}
      <div className="srv-table-head">
        <span className="srv-spacer" />
        <button type="button" className="secondary-action" onClick={() => setReload((n) => n + 1)} disabled={loading} aria-label="تحديث"><RefreshCw size={14} /></button>
        {canExport && <><button type="button" className="secondary-action" onClick={exportXlsx} disabled={exporting || total === 0}><Download size={14} /> {exporting ? 'جارٍ التصدير…' : 'تصدير Excel'}</button><button type="button" className="secondary-action" onClick={exportCsv} disabled={exporting || total === 0}><Download size={14} /> تصدير CSV</button></>}
      </div>

      {selectedRows.length > 0 && bulkActions.length > 0 && (
        <div className="srv-bulk"><b>{selectedRows.length} محدد</b>
          {bulkActions.map((a) => <button key={a.label} type="button" className={a.danger ? 'table-action danger' : 'table-action'} disabled={bulkRunning} onClick={() => runBulk(a)}>{a.label}</button>)}
          <button type="button" className="table-action" onClick={() => setSelected({})}>إلغاء التحديد</button>
        </div>
      )}

      {warning && <div className="inline-warning" role="status">{warning} <button type="button" className="table-action" onClick={() => setWarning('')}>إخفاء</button></div>}
      {error && <div className="inline-error" role="alert">{error} <button type="button" className="table-action" onClick={() => setReload((n) => n + 1)}>إعادة المحاولة</button></div>}

      <div className={`table-scroll srv-table ${loading ? 'is-loading' : ''}`}>
        <table className="pro-table">
          <thead><tr>
            {detail && <th className="srv-expand" aria-label="تفاصيل" />}
            {bulkActions.length > 0 && <th className="srv-check"><input type="checkbox" checked={allOnPage} onChange={toggleAll} aria-label="تحديد الكل" /></th>}
            {shown.map((c, ci) => (
              <th key={c.key} className={ci >= 5 ? 'col-secondary' : undefined} style={c.nowrap ? { whiteSpace: 'nowrap' } : undefined} aria-sort={c.sort && sort.column === c.sort ? (sort.asc ? 'ascending' : 'descending') : undefined}>
                {c.sort ? <button type="button" className="srv-sort" onClick={() => setSort((s) => ({ column: c.sort!, asc: s.column === c.sort ? !s.asc : true }))}>{c.header}{sort.column === c.sort ? (sort.asc ? ' ▲' : ' ▼') : ''}</button> : c.header}
              </th>
            ))}
          </tr></thead>
          <tbody>
            {rows.map((row) => {
              const rowId = keyOf(row);
              const open = openDetail === rowId;
              return (
                <Fragment key={rowId}>
                  <tr className={`${onRowClick ? 'srv-clickable' : ''} ${rowClassName?.(row) || ''}`} onClick={onRowClick ? () => onRowClick(row) : undefined}
                    tabIndex={onRowClick ? 0 : undefined} role={onRowClick ? 'button' : undefined}
                    onKeyDown={onRowClick ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onRowClick(row); } } : undefined}>
                    {detail && <td className="srv-expand"><button type="button" className={open ? 'open' : ''} aria-expanded={open} aria-label={open ? 'إخفاء التفاصيل' : 'عرض التفاصيل'} onClick={(e) => { e.stopPropagation(); setOpenDetail(open ? null : rowId); }}><ChevronDown size={14} /></button></td>}
                    {bulkActions.length > 0 && <td className="srv-check" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={!!selected[rowId]} onChange={() => toggleOne(row)} aria-label="تحديد السجل" /></td>}
                    {shown.map((c, ci) => <td key={c.key} className={ci >= 5 ? 'col-secondary' : undefined} data-label={c.header} style={c.nowrap ? { whiteSpace: 'nowrap' } : undefined}>{c.render(row)}</td>)}
                  </tr>
                  {detail && open && <tr className="srv-detail"><td className="srv-detail-cell" colSpan={shown.length + (bulkActions.length > 0 ? 1 : 0) + 1}>{detail(row)}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!loading && !error && rows.length === 0 && <div className="empty-row"><b>{emptyTitle}</b><small>{emptyHint}</small></div>}
        {!loading && error && rows.length === 0 && <div className="empty-row" role="alert"><b>تعذر تحميل البيانات</b><small>{error}</small></div>}
        {loading && rows.length === 0 && <div className="loading-line"><span />{slowLoad ? 'الاستعلام بياخد وقت أطول من المعتاد… الصفحة شغالة، استنى شوية.' : 'جارٍ التحميل…'}</div>}
      </div>

      {total > 0 && <div className="srv-pager">
        <small>{`عرض ${fmt(from)}–${fmt(to)} من ${fmt(total)} · صفحة ${fmt(page)} من ${fmt(pages)}`}</small>
        <div className="srv-pages">
          <button type="button" className="table-action" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)} aria-label="السابق"><ChevronRight size={14} /> السابق</button>
          {pageWindow(page, pages).map((p, i) => p === '…' ? <span key={`g${i}`} className="srv-gap">…</span> : (
            <button key={p} type="button" className={`table-action ${p === page ? 'active' : ''}`} aria-current={p === page ? 'page' : undefined} disabled={loading} onClick={() => setPage(p)}>{fmt(p)}</button>
          ))}
          <button type="button" className="table-action" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)} aria-label="التالي">التالي <ChevronLeft size={14} /></button>
        </div>
        <label className="srv-size"><span>في الصفحة</span>
          <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>{pageSizes.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        </label>
      </div>}
    </div>
  );
}
