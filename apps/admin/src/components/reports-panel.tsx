'use client';

import { isIsoDay } from '@/lib/dates';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Panel } from './dashboard-panels';
import { DateFilterInput } from './data-table';
import { isOverviewResult, reportLoadMessage } from '@/lib/report-loading';
import { fmt, fmtMoney } from '@/lib/format';
import { csvCell } from '@/lib/table-utils';
import ProductSalesPanel from './product-sales-panel';

const money = (minor: unknown) => fmtMoney(minor);
const num = (n: unknown) => fmt(Number(n || 0));
const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const shift = (iso: string, d: number) => { const x = new Date(`${iso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
function download(name: string, header: string[], rows: unknown[][]) {
  const csv = '\ufeff' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `${name}-${cairoToday()}.csv`; a.click(); URL.revokeObjectURL(url);
}

type Tab = 'sales' | 'products' | 'attendance' | 'expenses';

export default function ReportsPanel({ db, role, branchId }: { db: any; role: string; branchId?: string | null }) {
  const today = useMemo(cairoToday, []);
  const canExport = ['super_admin', 'admin', 'branch'].includes(role);
  // A branch manager reads one branch, so the filter offers that branch instead of three they cannot see.
  const onlyBranch = role === 'branch' ? (branchId || null) : null;
  const canPickBranch = canExport && !onlyBranch;
  const [tab, setTab] = useState<Tab>('sales');
  const [from, setFrom] = useState(shift(today, -29));
  const [to, setTo] = useState(today);
  const [branch, setBranch] = useState(onlyBranch || '');
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [sales, setSales] = useState<any>(null);
  const [att, setAtt] = useState<any[]>([]);
  const [exp, setExp] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => { if (db && canPickBranch) db.from('branches').select('id,name').eq('active', true).order('name').then((r: any) => setBranches((r.data || []).filter((b: any) => !onlyBranch || b.id === onlyBranch))); }, [db, canPickBranch, onlyBranch]);

  const load = useCallback(async () => {
    // An error belongs to the report that produced it: switching to the products tab used to leave the previous
    // report's sentence sitting above a tab it has nothing to do with.
    setError('');
    if (tab === 'products') return;
    // A cleared or half-typed date used to reach the database and come back as a 500 over the report; the field's own
    // hint says what to write, so the request is simply not sent until both ends are real days.
    if (!isIsoDay(from) || !isIsoDay(to)) { setSales(null); setAtt([]); setExp([]); setError('اكتب تاريخ البداية وتاريخ النهاية بصيغة يوم/شهر/سنة.'); setLoading(false); return; }
    setLoading(true);
    const args = { p_from: from, p_to: to, p_branch: branch || null };
    try {
      const { data, error } = await (tab === 'sales' ? db.rpc('admin_overview_stats', args) : tab === 'attendance' ? db.rpc('admin_attendance_report', args) : db.rpc('admin_expense_report', args));
      if (error) throw error;
      if (tab === 'sales') {
        if (!isOverviewResult(data,true)) throw new Error('INCOMPLETE_SALES_REPORT');
        setSales(data);
      } else {
        if (!Array.isArray(data)) throw new Error('INCOMPLETE_REPORT');
        if (tab === 'attendance') setAtt(data); else setExp(data);
      }
    } catch(error) {setError(reportLoadMessage(error, tab === 'sales' ? 'admin_overview_stats' : tab === 'attendance' ? 'admin_attendance_report' : 'admin_expense_report'));if(tab==='sales')setSales(null);else if(tab==='attendance')setAtt([]);else setExp([]);}
    finally {setLoading(false);}
  }, [db, tab, from, to, branch]);
  useEffect(() => { void load(); }, [load]);

  const tabs: [Tab, string][] = [['sales', 'المبيعات والأرباح'], ['products', 'مبيعات الأصناف'], ['attendance', 'الحضور والنقاط'], ['expenses', 'المصروفات']];
  const expTotal = exp.reduce((n, r) => n + Number(r.total_minor || 0), 0);

  return (
    <>
      <div className="notif-tabs ops-tabs" role="tablist">{tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}</div>
      <div className="ov-filters">
        <label className="srv-filter"><span>من</span><DateFilterInput label="من" value={from} onChange={setFrom} /></label>
        <label className="srv-filter"><span>إلى</span><DateFilterInput label="إلى" value={to} onChange={setTo} /></label>
        {canPickBranch && <label className="srv-filter"><span>الفرع</span><select value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">كل الفروع</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <button type="button" className="secondary-action" onClick={() => (tab === 'products' ? setTick((value) => value + 1) : load())} disabled={loading}><RefreshCw size={14} /> تحديث</button>
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {loading && <div className="loading-line"><span />جارٍ حساب التقرير…</div>}

      {tab === 'sales' && sales && (
        <>
          <div className="stat-grid">
            <div className="metric-card"><div className="metric-top"><span>صافي المبيعات</span></div><b>{money(sales.sales.net_minor)}</b><small>إجمالي {money(sales.sales.total_minor)} − مرتجعات {money(sales.sales.returns_minor)}</small></div>
            <div className="metric-card"><div className="metric-top"><span>عدد الفواتير</span></div><b>{num(sales.sales.count)}</b><small>متوسط الفاتورة {money(sales.sales.avg_ticket_minor)}</small></div>
            <div className="metric-card"><div className="metric-top"><span>ربح تقديري</span></div><b>{money(sales.profit.estimated_minor)}</b><small>تكلفة مسجلة لـ {num(sales.profit.cost_coverage_pct)}٪ من البنود{Number(sales.profit.uncosted_lines || 0) > 0 ? ` · ${num(sales.profit.uncosted_lines)} بند بلا تكلفة (${money(sales.profit.uncosted_revenue_minor)}) خارج الربح` : ''}</small></div>
            <div className="metric-card"><div className="metric-top"><span>المصروفات</span></div><b>{money(sales.expenses_minor)}</b><small>صافي تقديري بعد المصروفات {money(Number(sales.profit.estimated_minor) - Number(sales.expenses_minor))}</small></div>
          </div>
          <Panel title="المبيعات حسب الفرع" tools={canExport && <button type="button" className="secondary-action" onClick={() => download('sales-by-branch', ['الفرع', 'الفواتير', 'المبيعات'], sales.by_branch.map((b: any) => [b.name, b.count, Number(b.total) / 100]))}><Download size={14} /> CSV</button>}>
            <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الفرع</th><th>الفواتير</th><th>المبيعات</th></tr></thead><tbody>{sales.by_branch.map((b: any) => <tr key={b.branch_id}><td data-label="الفرع">{b.name}</td><td data-label="الفواتير">{num(b.count)}</td><td data-label="المبيعات"><b>{money(b.total)}</b></td></tr>)}</tbody></table></div>
          </Panel>
          <Panel title="الأكثر مبيعًا" tools={canExport && <button type="button" className="secondary-action" onClick={() => download('top-models', ['الموديل', 'الكود', 'القطع', 'الإيراد'], sales.top_models.map((m: any) => [m.model, m.code, m.qty, Number(m.revenue) / 100]))}><Download size={14} /> CSV</button>}>
            <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الموديل</th><th>القطع</th><th>الإيراد</th></tr></thead><tbody>{sales.top_models.map((m: any) => <tr key={m.code}><td data-label="الموديل">{m.model} <span className="code-text">{m.code}</span></td><td data-label="القطع">{num(m.qty)}</td><td data-label="الإيراد"><b>{money(m.revenue)}</b></td></tr>)}</tbody></table></div>
          </Panel>
          <Panel title="المبيعات اليومية" tools={canExport && <button type="button" className="secondary-action" onClick={() => download('daily-sales', ['التاريخ', 'الفواتير', 'المبيعات'], sales.series.map((s: any) => [s.date, s.count, Number(s.total) / 100]))}><Download size={14} /> CSV</button>}>
            <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>التاريخ</th><th>الفواتير</th><th>المبيعات</th></tr></thead><tbody>{[...sales.series].reverse().map((s: any) => <tr key={s.date}><td data-label="التاريخ">{s.date}</td><td data-label="الفواتير">{num(s.count)}</td><td data-label="المبيعات">{money(s.total)}</td></tr>)}</tbody></table></div>
          </Panel>
        </>
      )}

      {tab === 'products' && <ProductSalesPanel key={tick} db={db} from={from} to={to} branch={branch} canExport={canExport} />}

      {tab === 'attendance' && (
        <Panel title="تقرير الحضور والنقاط" sub="أيام الحضور والتأخير والانصراف المبكر والغياب وصافي النقاط (يشمل التصحيحات والتسويات)" tools={canExport && <button type="button" className="secondary-action" onClick={() => download('attendance-report', ['الموظف', 'الفرع', 'أيام الحضور', 'تأخير', 'انصراف مبكر', 'إضافي', 'غياب بدون عذر', 'غياب بعذر/عطلة', 'النقاط'], att.map((r) => [r.full_name, r.branch_name, r.days_present, r.late_count, r.early_leave_count, r.overtime_count, r.unexcused_absences, r.excused_absences, Number(r.points)]))}><Download size={14} /> CSV</button>}>
          <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الموظف</th><th>الفرع</th><th>أيام الحضور</th><th>تأخير</th><th>انصراف مبكر</th><th>إضافي</th><th>غياب</th><th>بعذر/عطلة</th><th>النقاط</th></tr></thead><tbody>
            {att.map((r) => <tr key={r.employee_id}><td data-label="الموظف"><b>{r.full_name}</b></td><td data-label="الفرع">{r.branch_name || '—'}</td><td data-label="أيام الحضور">{num(r.days_present)}</td><td data-label="تأخير">{num(r.late_count)}</td><td data-label="انصراف مبكر">{num(r.early_leave_count)}</td><td data-label="إضافي">{num(r.overtime_count)}</td><td data-label="غياب">{num(r.unexcused_absences)}</td><td data-label="بعذر/عطلة">{num(r.excused_absences)}</td><td data-label="النقاط"><b className={Number(r.points) < 0 ? 'score-negative' : 'score-positive'}>{num(r.points)}</b></td></tr>)}
          </tbody></table>{!loading && att.length === 0 && <div className="empty-row"><b>لا توجد بيانات حضور في الفترة</b></div>}</div>
        </Panel>
      )}

      {tab === 'expenses' && (
        <Panel title="المصروفات حسب التصنيف" sub={`إجمالي الفترة: ${money(expTotal)}`} tools={canExport && <button type="button" className="secondary-action" onClick={() => download('expenses-by-category', ['التصنيف', 'عدد القيود', 'الإجمالي'], exp.map((r) => [r.category, r.entries, Number(r.total_minor) / 100]))}><Download size={14} /> CSV</button>}>
          <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>التصنيف</th><th>القيود</th><th>الإجمالي</th><th>النسبة</th></tr></thead><tbody>
            {exp.map((r) => <tr key={r.category}><td data-label="التصنيف">{r.category}</td><td data-label="القيود">{num(r.entries)}</td><td data-label="الإجمالي"><b>{money(r.total_minor)}</b></td><td data-label="النسبة">{expTotal ? num(Math.round((Number(r.total_minor) / expTotal) * 100)) : 0}٪</td></tr>)}
          </tbody></table>{!loading && exp.length === 0 && <div className="empty-row"><b>لا توجد مصروفات في الفترة</b></div>}</div>
        </Panel>
      )}
    </>
  );
}
