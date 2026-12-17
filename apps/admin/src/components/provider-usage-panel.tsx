'use client';

import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RefreshCw } from 'lucide-react';
import styles from './insights.module.css';

type ProviderId = 'cloudflare' | 'supabase' | 'vercel';
type Status = 'not_configured' | 'unauthorized' | 'unavailable' | 'not_supported';
type Metric = { label: string; unit: string; value: number; reference?: number };
type Card = { id: ProviderId; status: 'ok'; measuredAt: string; metrics: Metric[]; from?: string; to?: string } | { id: ProviderId; status: Status; dashboardUrl?: string }
  | { id: 'cloudflare'; status: 'last_known'; measuredAt: string; metrics: Metric[]; needsReadToken: boolean; from?: never; to?: never };
const labels: Record<ProviderId, string> = { cloudflare: 'Cloudflare R2', supabase: 'Supabase', vercel: 'Vercel' };
const details: Record<ProviderId, string> = {
  cloudflare: 'لقطة للتخزين على حساب R2 كله. المرجع 10 GB للتخزين العادي. الحصة المجانية الشهرية تُحسب بوحدة GB-month، مش بس من حجم اللحظة دي.',
  supabase: 'قراءة حجم قاعدة postgres من Supabase. استهلاك نقل البيانات والفاتورة مش ظاهرين في مصدر الأرقام ده.',
  vercel: 'إجماليات لكل بند ووحدة على حساب Vercel، من واجهة الفوترة، من غير فصل حسب المشروع.',
};
const statuses: Record<Status, string> = {
  not_configured: 'الربط بمصدر الاستهلاك لسه مش متضبط.',
  unauthorized: 'المصدر رفض صلاحية قراءة الاستهلاك.',
  unavailable: 'الأرقام مش متاحة من المصدر حاليًا.',
  not_supported: 'واجهة الفوترة مش بتعرض بيانات للحساب ده. راجع صفحة Usage في Vercel.',
};
const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const timestamp = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' });
function display(value: number, unit: string) {
  if (unit !== 'bytes') return `${fmt.format(value)} ${unit}`;
  if (value >= 1e9) return `${fmt.format(value / 1e9)} GB`;
  if (value >= 1e6) return `${fmt.format(value / 1e6)} MB`;
  if (value >= 1e3) return `${fmt.format(value / 1e3)} KB`;
  return `${fmt.format(value)} B`;
}

export default function ProviderUsagePanel({ db }: { db: SupabaseClient }) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ version: number; cards?: Card[]; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      try {
        const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '');
        if (!base) { setResult({ version, error: 'خدمة الاستهلاك لسه مش متضبطة.' }); return; }
        const token = (await db.auth.getSession()).data.session?.access_token;
        if (abort.signal.aborted) return;
        if (!token) { setResult({ version, error: 'سجّل الدخول تاني عشان تشوف الاستهلاك.' }); return; }
        const response = await fetch(`${base}/v1/admin/provider-usage`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: abort.signal });
        if (!response.ok) {
          if (!abort.signal.aborted) setResult({ version, error: response.status === 403 ? 'شاشة الاستهلاك متاحة للسوبر أدمن بس.' : 'تعذر تحميل الاستهلاك.' });
          return;
        }
        const { providers } = await response.json() as { providers: Card[] };
        if (!abort.signal.aborted) setResult({ version, cards: providers });
      } catch { if (!abort.signal.aborted) setResult({ version, error: 'تعذر الاتصال بخدمة الاستهلاك.' }); }
    })();
    return () => abort.abort();
  }, [db, version]);
  const current = result?.version === version ? result : undefined;
  return <div className={styles.surface}>
    <div className={styles.toolbar}><p className={styles.notice}>أرقام من كل مزود. لو المصدر مش متاح، مش بنعرض صفر أو تقدير مكانه.</p><button type="button" className={styles.refresh} disabled={!current} onClick={() => setVersion(v => v + 1)}><RefreshCw size={15} aria-hidden="true"/> تحديث</button></div>
    {!current ? <p className={styles.empty} role="status">جارٍ تحميل الاستهلاك…</p> : current.error ? <p className={styles.empty} role="alert">{current.error}</p> : <div className={styles.providers}>
      {current.cards?.map(card => <section className={styles.panel} key={card.id}>
        <h2 dir="ltr" style={{ textAlign: 'right' }}>{labels[card.id]}</h2>
        <p className={styles.muted}>{details[card.id]}</p>
        {card.status === 'last_known' && card.needsReadToken && <p className={styles.muted}>التحديث محتاج توكن Cloudflare للقراءة فقط.</p>}
        {card.status !== 'ok' && card.status !== 'last_known' ? <div className={styles.empty}>{statuses[card.status]} {card.dashboardUrl && <a href={card.dashboardUrl} target="_blank" rel="noopener noreferrer">افتح صفحة Usage</a>}</div> : <>
          <p className={card.status === 'last_known' ? styles.snapshot : styles.muted}>{card.status === 'last_known' ? 'آخر قراءة محفوظة (مش مباشرة): ' : 'وقت قراءة المصدر: '}<time dateTime={card.measuredAt}>{timestamp.format(new Date(card.measuredAt))}</time></p>
          {card.from && card.to && <p className={styles.muted}>من <bdi>{card.from}</bdi> لحد قبل <bdi>{card.to}</bdi> (بتوقيت لوس أنجلوس)</p>}
          {card.metrics.length === 0 ? <p className={styles.empty}>المصدر مارجعش بنود استهلاك للفترة دي.</p> : <dl>{card.metrics.map((metric, i) => <div className={styles.metric} key={`${metric.label}:${metric.unit}:${i}`}>
            <dt><bdi>{metric.label}</bdi>{metric.reference && <div className={styles.gauge} aria-hidden="true"><span style={{ width: `${Math.min(100, 100 * metric.value / metric.reference)}%` }}/></div>}</dt>
            <dd><bdi dir="ltr">{display(metric.value, metric.unit)}{metric.reference ? ` / ${display(metric.reference, metric.unit)}` : ''}</bdi></dd>
          </div>)}</dl>}
        </>}
      </section>)}
    </div>}
  </div>;
}
