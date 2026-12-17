'use client';

import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RefreshCw, Users, MousePointer2, Eye, ShoppingBag } from 'lucide-react';
import styles from './insights.module.css';

const fmt = new Intl.NumberFormat('en-US');
const dayFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'short', day: 'numeric', timeZone: 'UTC' });
type Path = { path: string; visitors: number; views?: number; visits?: number; id?: string; name?: string; code?: string };
type Summary = { visitors: number; visits: number; views: number; productViews: number; daily: { day: string; views: number; visitors: number }[]; entries: Path[]; pages: Path[]; products: Path[] };
const periods = [{ value: 1, label: 'النهارده' }, { value: 7, label: 'آخر ٧ أيام' }, { value: 30, label: 'آخر ٣٠ يوم' }];

function Rank({ title, caption, rows, entry = false }: { title: string; caption: string; rows: Path[]; entry?: boolean }) {
  return <section className={styles.panel}>
    <h2>{title}</h2><p className={styles.muted}>{caption}</p>
    {rows.length === 0 ? <p className={styles.empty}>مفيش بيانات في الفترة دي.</p> : <table className={styles.rank}>
      <thead><tr><th scope="col">{rows.some(row => row.id) ? 'المنتج' : 'الصفحة'}</th><th scope="col">{entry ? 'الزيارات' : 'المشاهدات'}</th><th scope="col">الزوار</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id || row.path}>
        <th scope="row">{row.name ? <><span>{row.name}</span>{row.code && <bdi className={styles.path}>{row.code}</bdi>}</> : <bdi className={styles.path} dir="ltr">{row.path}</bdi>}</th>
        <td>{fmt.format((entry ? row.visits : row.views) ?? 0)}</td><td>{fmt.format(row.visitors)}</td>
      </tr>)}</tbody>
    </table>}
  </section>;
}

export default function StoreInsightsPanel({ db }: { db: SupabaseClient }) {
  const [days, setDays] = useState(7);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: Summary; error?: string }>();
  const key = `${days}:${version}`;
  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      try {
        const response = await db.rpc('store_visit_insights', { p_days: days }).abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (response.error || !response.data) {
          setResult({ key, error: response.error?.code === '42501' ? 'مالكش صلاحية تشوف إحصائيات الزيارات.' : 'تعذر تحميل الإحصائيات. جرّب تحدّث الصفحة.' });
        } else setResult({ key, data: response.data as Summary });
      } catch { if (!abort.signal.aborted) setResult({ key, error: 'تعذر الاتصال. جرّب تحدّث الصفحة.' }); }
    })();
    return () => abort.abort();
  }, [db, days, key]);
  const current = result?.key === key ? result : undefined;
  const summary = current?.data;
  const dailyMax = Math.max(1, ...(summary?.daily ?? []).map(day => day.views));
  const stats = summary ? [
    { label: 'الزوار الفريدون', value: summary.visitors, Icon: Users },
    { label: 'الزيارات', value: summary.visits, Icon: MousePointer2 },
    { label: 'مشاهدات الصفحات', value: summary.views, Icon: Eye },
    { label: 'مشاهدات المنتجات', value: summary.productViews, Icon: ShoppingBag },
  ] : [];

  return <div className={styles.surface}>
    <div className={styles.toolbar}>
      <div className={styles.periods} role="group" aria-label="الفترة">{periods.map(period => <button type="button" key={period.value} aria-pressed={days === period.value} onClick={() => setDays(period.value)}>{period.label}</button>)}</div>
      <button type="button" className={styles.refresh} onClick={() => setVersion(value => value + 1)}><RefreshCw size={15} aria-hidden="true"/> تحديث</button>
    </div>
    <p className={styles.notice}>الزائر هو متصفح، مش حساب أو شخص مؤكد. الزيارات اللي المتصفح بيمنع تسجيلها مش بتظهر. الفترات بتوقيت القاهرة.</p>
    {!current ? <p className={styles.empty} role="status">جارٍ تحميل إحصائيات المتجر…</p> : current.error ? <p className={styles.empty} role="alert">{current.error}</p> : summary && <>
      <div className={styles.stats} aria-label="ملخص الفترة">{stats.map(({ label, value, Icon }) => <div className={styles.stat} key={label}><div><Icon size={16} aria-hidden="true"/><span>{label}</span></div><strong>{fmt.format(value)}</strong></div>)}</div>
      <div className={styles.two}>
        <Rank title="صفحات الدخول" caption="أول صفحة لكل زيارة نشطت في الفترة. أعلى ٢٥ صفحة." rows={summary.entries} entry/>
        <Rank title="المنتجات اللي اتشافت" caption="أعلى ٢٥ منتج حسب مشاهدات صفحة المنتج." rows={summary.products}/>
      </div>
      <div className={styles.two}>
        <Rank title="كل الصفحات" caption="أعلى ٢٥ صفحة حسب المشاهدات، سواء كانت صفحة الدخول أو بعدها." rows={summary.pages}/>
        <section className={styles.panel}>
          <h2>حركة المتجر يوم بيوم</h2><p className={styles.muted}>عدد المشاهدات والزوار الفريدين لكل يوم.</p>
          <div className={styles.daily}><table className={styles.rank}><thead><tr><th scope="col">اليوم</th><th scope="col">المشاهدات</th><th scope="col">الزوار</th></tr></thead><tbody>
            {summary.daily.map(day => <tr key={day.day}><th scope="row"><time dateTime={day.day}>{dayFmt.format(new Date(`${day.day}T00:00:00Z`))}</time></th><td><div className={styles.bar} aria-hidden="true"><span style={{ width: `${day.views / dailyMax * 100}%` }}/></div>{fmt.format(day.views)}</td><td>{fmt.format(day.visitors)}</td></tr>)}
          </tbody></table></div>
        </section>
      </div>
    </>}
  </div>;
}
