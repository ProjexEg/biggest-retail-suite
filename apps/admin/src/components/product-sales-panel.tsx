'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { Panel } from './dashboard-panels';
import { isProductSalesResult, reportLoadMessage } from '@/lib/report-loading';
import { fmt, fmtMoney } from '@/lib/format';

type Column = { id: string; name: string; kind: string };
type Cell = { qty: number; revenue_minor: number; returned_qty: number; refunds_minor: number };
type Variant = { id: string; sku: string; size: string; color: string; qty: number; returned_qty: number; net_qty: number; revenue_minor: number; returns_minor: number; net_minor: number; cells: Record<string, Cell> };
type Product = { id: string; name: string; code: string; qty: number; returned_qty: number; net_qty: number; revenue_minor: number; returns_minor: number; net_minor: number; cells: Record<string, Cell>; variants: Variant[] };
type Result = {
  range: { from: string; to: string; branch: string | null };
  totals: { qty: number; returned_qty: number; net_qty: number; revenue_minor: number; returns_minor: number; net_minor: number; invoices: number; orders: number; products: number };
  columns: Column[];
  rows: Product[];
};

const num = (value: unknown) => fmt(Number(value || 0));
const money = (value: unknown) => fmtMoney(value);
const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const cell = (value: unknown) => { const text = value == null ? '' : String(value); return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
const saleCount = (r: Result) => r.totals.invoices + r.totals.orders;

export default function ProductSalesPanel({ db, from, to, branch, canExport }: { db: any; from: string; to: string; branch: string; canExport: boolean }) {
  const [data, setData] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data: result, error: failure } = await db.rpc('admin_product_sales', { p_from: from, p_to: to, p_branch: branch || null });
      if (failure) throw failure;
      if (!isProductSalesResult(result)) throw new Error('INCOMPLETE_PRODUCT_SALES');
      setData(result);
    } catch (failure) { setError(reportLoadMessage(failure)); setData(null); }
    finally { setLoading(false); }
  }, [db, from, to, branch]);
  useEffect(() => { void load(); }, [load]);

  const columns = data?.columns || [];
  const rows = data?.rows || [];
  const columnTotal = (id: string) => rows.reduce((sum, row) => sum + Number(row.cells[id]?.qty || 0), 0);
  const columnValue = (id: string) => rows.reduce((sum, row) => sum + Number(row.cells[id]?.revenue_minor || 0), 0);
  const headers = useMemo(() => ['الصنف', 'القطع', 'مرتجع', 'صافي القطع', 'القيمة', 'صافي القيمة', ...columns.map((column) => column.name)], [columns]);

  const exportRows = () => {
    const header = ['الصنف', 'الكود', 'القطع', 'المرتجع', 'صافي القطع', 'القيمة', 'قيمة المرتجع', 'صافي القيمة', ...columns.flatMap((column) => [`${column.name} قطع`, `${column.name} قيمة`])];
    const body = rows.map((row) => [row.name, row.code, row.qty, row.returned_qty, row.net_qty, Number(row.revenue_minor) / 100, Number(row.returns_minor) / 100, Number(row.net_minor) / 100,
      ...columns.flatMap((column) => [Number(row.cells[column.id]?.qty || 0), Number(row.cells[column.id]?.revenue_minor || 0) / 100])]);
    const csv = '\ufeff' + [header, ...body].map((line) => line.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `product-sales-${cairoToday()}.csv`; link.click(); URL.revokeObjectURL(url);
  };

  const figures = (item: Product | Variant) => [
    <b>{num(item.qty)}</b>,
    num(item.returned_qty),
    <b>{num(item.net_qty)}</b>,
    money(item.revenue_minor),
    <b>{money(item.net_minor)}</b>,
    ...columns.map((column) => {
      const values = item.cells[column.id];
      if (!values || (!values.qty && !values.returned_qty)) return <span className="muted">—</span>;
      return <><b>{num(values.qty)}</b><br /><small className="muted">{money(values.revenue_minor)}</small></>;
    }),
  ];

  return (
    <>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {loading && <div className="loading-line"><span />جارٍ حساب مبيعات الأصناف…</div>}

      {data && !error && (
        <>
          <div className="stat-grid">
            <div className="metric-card"><div className="metric-top"><span>صافي القطع</span></div><b>{num(data.totals.net_qty)}</b><small>{num(data.totals.qty)} قطعة − {num(data.totals.returned_qty)} مرتجع</small></div>
            <div className="metric-card"><div className="metric-top"><span>صافي القيمة</span></div><b>{money(data.totals.net_minor)}</b><small>{money(data.totals.revenue_minor)} − مرتجعات {money(data.totals.returns_minor)}</small></div>
            <div className="metric-card"><div className="metric-top"><span>الفواتير والطلبات</span></div><b>{num(saleCount(data))}</b><small>كاشير {num(data.totals.invoices)} · أونلاين {num(data.totals.orders)}</small></div>
            <div className="metric-card"><div className="metric-top"><span>الأصناف المباعة</span></div><b>{num(data.totals.products)}</b><small>كل صنف اتشال منه قطعة واحدة على الأقل</small></div>
          </div>

          <Panel title="مبيعات الأصناف" sub="القطع والقيمة لكل صنف، موزّعة على كل فرع وعلى المتجر الأونلاين. اضغط على الصنف تشوف المقاسات والألوان."
            tools={canExport && <button type="button" className="secondary-action" onClick={exportRows} disabled={!rows.length}><Download size={14} /> CSV</button>}>
            <div className="table-scroll srv-table">
              <table className="pro-table">
                <thead><tr><th className="srv-expand" aria-label="المقاسات والألوان" />{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead>
                <tbody>
                  {rows.map((row) => {
                    const expanded = open === row.id;
                    return (
                      <Fragment key={row.id}>
                        <tr>
                          <td className="srv-expand"><button type="button" className={expanded ? 'open' : ''} aria-expanded={expanded} aria-label={expanded ? 'إخفاء المقاسات' : 'عرض المقاسات'} onClick={() => setOpen(expanded ? null : row.id)}><ChevronDown size={14} /></button></td>
                          <td data-label="الصنف"><b>{row.name}</b> <span className="code-text">{row.code}</span></td>
                          {figures(row).map((value, index) => <td key={index} data-label={headers[index + 1]}>{value}</td>)}
                        </tr>
                        {expanded && (
                          <tr className="srv-detail"><td className="srv-detail-cell" colSpan={headers.length + 1}>
                            <div className="table-scroll">
                              <table className="pro-table">
                                <thead><tr><th>المقاس</th><th>اللون</th><th>SKU</th><th>القطع</th><th>مرتجع</th><th>صافي</th><th>القيمة</th><th>صافي القيمة</th>{columns.map((column) => <th key={column.id}>{column.name}</th>)}</tr></thead>
                                <tbody>
                                  {row.variants.map((variant) => (
                                    <tr key={variant.id}>
                                      <td data-label="المقاس"><b>{variant.size || '—'}</b></td>
                                      <td data-label="اللون">{variant.color || '—'}</td>
                                      <td data-label="SKU"><span className="code-text">{variant.sku}</span></td>
                                      {figures(variant).map((value, index) => <td key={index}>{value}</td>)}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {!rows.length && <tr><td colSpan={headers.length + 1}><div className="empty-row"><b>لا توجد مبيعات في الفترة المختارة</b><small>غيّر التاريخ أو الفرع وجرّب تاني.</small></div></td></tr>}
                </tbody>
                {rows.length > 0 && (
                  <tfoot><tr><th>الإجمالي</th><th>{num(data.totals.qty)}</th><th>{num(data.totals.returned_qty)}</th><th>{num(data.totals.net_qty)}</th><th>{money(data.totals.revenue_minor)}</th><th>{money(data.totals.net_minor)}</th>{columns.map((column) => <th key={column.id}>{num(columnTotal(column.id))} <small className="muted">{money(columnValue(column.id))}</small></th>)}</tr></tfoot>
                )}
              </table>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
