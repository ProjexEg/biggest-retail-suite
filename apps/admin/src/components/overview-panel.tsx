'use client';

import { isIsoDay } from '@/lib/dates';
import { overviewKey, readOverviewCache, writeOverviewCache } from '../lib/overview-cache';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Boxes, CalendarClock, ClipboardCheck, FileText, RefreshCw, ShoppingBag, TrendingUp, Users, Wallet, Wifi } from 'lucide-react';
import { isOverviewResult, reportLoadMessage } from '@/lib/report-loading';
import { DateFilterInput } from './data-table';
import { fmt, fmtMoney } from '@/lib/format';

const money = (minor: unknown) => fmtMoney(minor);
const num = (n: unknown) => fmt(Number(n || 0));
const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const monthStart = (iso: string) => `${iso.slice(0, 8)}01`;

const ORDER_LABELS: Record<string, string> = { pending: 'جديد', confirmed: 'مؤكد', preparing: 'قيد التجهيز', shipped: 'تم الشحن', fulfilled: 'تم التسليم', cancelled: 'ملغي', returned: 'مرتجع' };
type Preset = 'today' | '7d' | '30d' | 'month' | 'custom';

function SalesChart({ series }: { series: { date: string; total: number; count: number }[] }) {
  const max = Math.max(1, ...series.map((s) => Number(s.total)));
  const w = 720; const h = 190; const pad = 24; const bar = Math.max(2, (w - pad * 2) / Math.max(1, series.length) - 3);
  const every = Math.ceil(series.length / 8);
  return (
    <svg viewBox={`0 0 ${w} ${h + 26}`} className="ov-chart" role="img" aria-label="المبيعات اليومية خلال الفترة المحددة">
      <line x1={pad} y1={h} x2={w - pad} y2={h} stroke="currentColor" opacity=".15" />
      {series.map((s, i) => {
        const bh = (Number(s.total) / max) * (h - 18);
        const x = pad + i * ((w - pad * 2) / series.length);
        return (
          <g key={s.date}>
            <rect x={x} y={h - bh} width={bar} height={Math.max(bh, Number(s.total) > 0 ? 2 : 0)} rx="2" fill="#2f6b4a"><title>{`${s.date} — ${money(s.total)} — ${s.count} فاتورة`}</title></rect>
            {i % every === 0 && <text x={x + bar / 2} y={h + 16} textAnchor="middle" fontSize="9" fill="currentColor" opacity=".55">{s.date.slice(5)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export default function OverviewPanel({ db, role, canFinance: financeAllowed, onNavigate, userId }: { db: any; role: string; canFinance?: boolean; userId?: string; onNavigate: (key: string) => void }) {
  const today = useMemo(cairoToday, []);
  const [preset, setPreset] = useState<Preset>('30d');
  const [from, setFrom] = useState(shift(today, -29));
  const [to, setTo] = useState(today);
  const [branch, setBranch] = useState('');
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const canPickBranch = ['super_admin', 'admin'].includes(role);
  // Same gate as the finance module itself, passed in by the shell that decided whether to show it: a custom role that
  // holds finance.manage sees the finance figures here too. The role check stays as the fallback for a caller that does
  // not pass it.
  const canFinance = financeAllowed ?? ['super_admin', 'admin'].includes(role);

  useEffect(() => {
    if (!db || !canPickBranch) return;
    db.from('branches').select('id,name').eq('active', true).order('name').then((r: any) => { if (!r.error) setBranches(r.data || []); });
  }, [db, canPickBranch]);

  function choose(p: Preset) {
    setPreset(p);
    if (p === 'today') { setFrom(today); setTo(today); }
    if (p === '7d') { setFrom(shift(today, -6)); setTo(today); }
    if (p === '30d') { setFrom(shift(today, -29)); setTo(today); }
    if (p === 'month') { setFrom(monthStart(today)); setTo(today); }
  }

  const load = useCallback(async () => {
    if (!db) return;
    const key = overviewKey(userId || '', from, to, branch || null);
    // The copy first: a person moving between screens should not pay for fifteen aggregates again inside the same
    // minute. Any write in the console clears every copy, so this can never show a figure older than the last save.
    const cached = readOverviewCache(key);
    if (cached) { setData(cached as any); setLoading(false); setError(''); return; }
    if (!isIsoDay(from) || !isIsoDay(to)) { setData(null); setLoading(false); setError('اكتب تاريخ البداية وتاريخ النهاية بصيغة يوم/شهر/سنة.'); return; }
    setLoading(true); setError('');
    try {
      // A statement timeout on the server is not the answer to the question: the same call has come back in under a
      // second right afterwards. One retry, then the person reads the sentence and can press تحديث themselves.
      const ask = () => db.rpc('admin_overview_stats', { p_from: from, p_to: to, p_branch: branch || null });
      let { data: res, error } = await ask();
      if (error && String(error.code || error.message || '').includes('57014')) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        ({ data: res, error } = await ask());
      }
      if (error) throw error;
      if (!isOverviewResult(res,canFinance)) throw new Error('INCOMPLETE_OVERVIEW');
      writeOverviewCache(key, res);
      setData(res);
    } catch(error) { setError(reportLoadMessage(error, 'admin_overview_stats'));setData(null); }
    finally { setLoading(false); }
  }, [db, from, to, branch,canFinance,userId]);
  useEffect(() => { void load(); }, [load]);

  const s = data?.sales; const online = data?.online; const stock = data?.stock; const pending = data?.pending;
  const ordersTotal = Object.values(online?.by_status || {}).reduce((a: number, b: any) => a + Number(b), 0);
  const uncostedLines = Number(data?.profit?.uncosted_lines || 0);
  const cards = data ? [
    ...(canFinance ? [
      { label: 'صافي المبيعات', value: money(s.net_minor), cap: `إجمالي ${money(s.total_minor)} − مرتجعات ${money(s.returns_minor)}`, icon: Wallet },
      { label: 'عدد الفواتير', value: num(s.count), cap: `متوسط الفاتورة ${money(s.avg_ticket_minor)}`, icon: FileText },
      // 0285: a line whose model carries no cost is no longer counted at cost 0, so the card says what it left out
      // instead of showing a profit that quietly includes that revenue.
      { label: 'ربح تقديري', value: money(data.profit.estimated_minor), cap: uncostedLines > 0 ? `${num(uncostedLines)} بند بلا تكلفة (${money(data.profit.uncosted_revenue_minor)}) خارج الربح · تكلفة مسجلة لـ ${num(data.profit.cost_coverage_pct)}٪ من البنود` : Number(data.profit.cost_coverage_pct) < 100 ? `تكلفة مسجلة لـ ${num(data.profit.cost_coverage_pct)}٪ من البنود فقط` : 'من تكلفة الموديلات المسجلة', icon: TrendingUp },
      { label: 'المصروفات', value: money(data.expenses_minor), cap: 'مصروفات الفترة', icon: Wallet },
    ] : []),
    ...(branch || !canFinance ? [] : [
      // The online orders are a part of net sales, not a figure beside it: the sales totals read sales_unified, which
      // already contains them. The card said only "online orders", so the two numbers read as two incomes on one screen.
      // 0285: the paid money and the count of every order shared one line, so «161 طلب» read as the number that made
      // that money. Each number now carries the set it counts: paid orders beside the paid money, every order beside the
      // status breakdown underneath.
      { label: 'الطلبات الإلكترونية (داخل صافي المبيعات)', value: money(online.revenue_minor), cap: `${num(online.paid_orders)} طلب مدفوع بقيمة ${money(online.paid_minor)} · ${num(ordersTotal)} طلب إجمالًا`, icon: ShoppingBag },
    ]),
    // The online account has no branch, so its card reads the online location's available stock (0193) and says so:
    // without the scope named, the same card looked like a company total and read a number it cannot sell from.
    role === 'online_manager'
      ? { label: 'قطع متاحة أونلاين', value: num(stock.units), cap: `مخزون موقع المتجر الإلكتروني بعد المحجوز · ${num(stock.out_of_stock_rows)} صنف نافد · ${num(stock.low_stock_rows)} منخفض`, icon: Boxes }
      : { label: `قطع في المخزون (${['super_admin', 'admin', 'accountant'].includes(role) ? 'كل المواقع' : 'فرعك'})`, value: num(stock.units), cap: `${num(stock.out_of_stock_rows)} صنف نافد · ${num(stock.low_stock_rows)} منخفض · المخازن والفروع والمتجر، لا المتجر وحده`, icon: Boxes },
    { label: 'عملاء جدد', value: num(data.customers_new), cap: 'سجلوا خلال الفترة', icon: Users },
    // A Friday with no shift scheduled is not a team that failed to show up: the zero now says which one it is.
    data.attendance_today.scheduled === 0 && !Number(data.attendance_today.events || 0)
      ? { label: 'حضور اليوم', value: '—', cap: 'مفيش شيفت مجدول النهاردة', icon: CalendarClock }
      : { label: 'حضور اليوم', value: num(data.attendance_today.events), cap: `${num(data.attendance_today.red)} حالة حمراء${Number(data.attendance_today.scheduled || 0) > 0 ? ` · ${num(data.attendance_today.scheduled)} مجدول` : ''}`, icon: CalendarClock },
  ] : [];

  return (
    <>
      <div className="ov-filters">
        <div className="ov-presets" role="group" aria-label="الفترة">
          {([['today', 'اليوم'], ['7d', '٧ أيام'], ['30d', '٣٠ يومًا'], ['month', 'هذا الشهر'], ['custom', 'مخصص']] as [Preset, string][]).map(([k, label]) => <button key={k} type="button" className={preset === k ? 'active' : ''} onClick={() => choose(k)}>{label}</button>)}
        </div>
        <label className="srv-filter"><span>من</span><DateFilterInput label="من" value={from} onChange={(iso) => { setPreset('custom'); setFrom(iso); }} /></label>
        <label className="srv-filter"><span>إلى</span><DateFilterInput label="إلى" value={to} onChange={(iso) => { setPreset('custom'); setTo(iso); }} /></label>
        {canPickBranch && <label className="srv-filter"><span>الفرع</span><select value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">كل الفروع</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <button type="button" className="secondary-action" onClick={load} disabled={loading}><RefreshCw size={14} /> تحديث</button>
      </div>

      {error && <div className="inline-error" role="alert">{error}</div>}

      {/* The alerts used to appear above the cards only once the numbers arrived, and every arrival pushed the
          cards down by their height: the overview's CLS was 0.32, all of it this one jump. The slot is reserved at
          the height of one row, and the alerts scroll sideways instead of wrapping into a second one. */}
      <div className="ov-alerts-slot">
      {data && (pending.approvals > 0 || pending.sync > 0 || pending.held_returns > 0 || pending.held_returns_expired > 0 || stock.out_of_stock_rows > 0 || stock.low_stock_rows > 0 || online.awaiting_payment > 0) && (
        <div className="ov-alerts">
          {pending.approvals > 0 && <button type="button" onClick={() => onNavigate('approvals')}><ClipboardCheck size={15} /> {num(pending.approvals)} طلب موافقة معلق</button>}
          {pending.sync > 0 && <button type="button" onClick={() => onNavigate('quotas')}><Wifi size={15} /> {num(pending.sync)} عملية فرع لم تُزامَن بعد</button>}
          {stock.out_of_stock_rows > 0 && <button type="button" onClick={() => onNavigate('stock')}><AlertTriangle size={15} /> {num(stock.out_of_stock_rows)} صنف/مقاس نافد في المواقع</button>}
          {stock.low_stock_rows > 0 && <button type="button" onClick={() => onNavigate('stock')}><AlertTriangle size={15} /> {num(stock.low_stock_rows)} صنف/مقاس قارب على النفاد</button>}
          {!branch && online.awaiting_payment > 0 && <button type="button" onClick={() => onNavigate('orders')}><ShoppingBag size={15} /> {num(online.awaiting_payment)} طلب إلكتروني بانتظار تحقق الدفع</button>}
          {pending.held_returns > 0 && <button type="button" onClick={() => onNavigate('returns')}><AlertTriangle size={15} /> {num(pending.held_returns)} مرتجع مستني فاتورته توصل</button>}
          {pending.held_returns_expired > 0 && <button type="button" onClick={() => onNavigate('returns')}><AlertTriangle size={15} /> {num(pending.held_returns_expired)} مرتجع انتهت مهلته وملوش فاتورة</button>}
        </div>
      )}
      </div>

      <div className="stat-grid ov-grid">
        {loading && !data ? Array.from({ length: 8 }).map((_, i) => <div className="metric-card ov-skeleton" key={i} />) : cards.map((c) => (
          <div className="metric-card" key={c.label}><div className="metric-top"><span>{c.label}</span><i><c.icon size={18} /></i></div><b>{c.value}</b><small>{c.cap}</small></div>
        ))}
      </div>

      {data && (
        <>
          {canFinance && <section className="data-panel ov-block"><div className="panel-heading"><div><b>المبيعات اليومية</b><small>كل يوم من الفترة المحددة، بتوقيت القاهرة</small></div></div><div className="ov-chart-box"><SalesChart series={data.series} /></div></section>}
          {canFinance && <div className="overview-grid">
            <section className="data-panel"><div className="panel-heading"><div><b>أداء الفروع</b><small>مبيعات الفترة لكل فرع نشط</small></div></div>
              <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الفرع</th><th>الفواتير</th><th>المبيعات</th></tr></thead><tbody>
                {data.by_branch.map((b: any) => <tr key={b.branch_id}><td data-label="الفرع">{b.name}</td><td data-label="الفواتير">{num(b.count)}</td><td data-label="المبيعات"><b>{money(b.total)}</b></td></tr>)}
              </tbody></table>{data.by_branch.length === 0 && <div className="empty-row"><b>لا توجد فروع نشطة</b></div>}</div>
            </section>
            <section className="data-panel"><div className="panel-heading"><div><b>الأكثر مبيعًا</b><small>أعلى ٥ موديلات بالإيراد</small></div></div>
              <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الموديل</th><th>القطع</th><th>الإيراد</th></tr></thead><tbody>
                {data.top_models.map((m: any) => <tr key={m.code}><td data-label="الموديل">{m.model} <span className="code-text">{m.code}</span></td><td data-label="القطع">{num(m.qty)}</td><td data-label="الإيراد"><b>{money(m.revenue)}</b></td></tr>)}
              </tbody></table>{data.top_models.length === 0 && <div className="empty-row"><b>لا توجد مبيعات في الفترة</b></div>}</div>
            </section>
          </div>}
          {!branch && Object.keys(online.by_status || {}).length > 0 && (
            <section className="data-panel ov-block"><div className="panel-heading"><div><b>الطلبات الإلكترونية حسب الحالة</b><small>{num(ordersTotal)} طلب أُنشئ خلال الفترة</small></div><button type="button" className="table-action" onClick={() => onNavigate('orders')}>فتح الطلبات</button></div>
              <div className="ov-status-row">{Object.entries(online.by_status).map(([k, v]) => <span key={k} className="state grey">{ORDER_LABELS[k] || k}: {num(v)}</span>)}</div>
            </section>
          )}
        </>
      )}
    </>
  );
}
