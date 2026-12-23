'use client';
import { useCallback, useEffect, useState } from 'react';
import { fmtDateTime } from '@/lib/format';

// What each till actually holds, reported with its heartbeat (0136). The point of this screen is that a device running on
// a default, or one that never received a key at all, looks wrong from across the room: silent keys and a missing report
// are red, a key that fell back to the office default is amber, and only "the office's value, arrived" is green.

type KeyReport = { key: string; valueType?: 'boolean' | 'number' | 'text' | null; effective?: string | null; source: 'office_value' | 'office_default' | 'never_received'; version?: number | null; receivedAt?: string | null };
type Row = { device_id: string; branch_id: string | null; received_at: string; sent_at: string | null; app_version: string | null; last_sync_at: string | null; last_bootstrap_at: string | null; from_bootstrap: boolean; silent_keys: string[] | null; keys: KeyReport[] | null };

const when = (v?: string | null) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return fmtDateTime(d);
};
const SOURCE: Record<string, { label: string; cls: string }> = {
  office_value: { label: 'قيمة المكتب', cls: 'state green' },
  office_default: { label: 'الافتراضي', cls: 'state amber' },
  never_received: { label: 'لم يصل', cls: 'state red' },
};

export default function DeviceSettingsPanel({ db }: { db: any }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [branches, setBranches] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [registered, setRegistered] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [reports, brs, registered] = await Promise.all([
      db.from('device_heartbeats').select('device_id,branch_id,received_at,sent_at,app_version,last_sync_at,last_bootstrap_at,from_bootstrap,silent_keys,keys').order('received_at', { ascending: false }),
      db.from('branches').select('id,name').eq('active', true),
      // The registration list is the other half of this screen's answer: a till can be registered and enabled there
      // while it has never sent one report here, and a person reading «صفر» alone would think nothing is installed.
      db.from('sync_devices_safe').select('id,active').eq('active', true),
    ]);
    if (reports.error) setError(reports.error.message);
    setRows(reports.data || []);
    setRegistered((registered.data || []).length);
    setBranches(Object.fromEntries((brs.data || []).map((b: any) => [b.id, b.name])));
    setLoading(false);
  }, [db]);
  useEffect(() => { void load(); }, [load]);

  const silent = rows.filter((r) => (r.silent_keys || []).length > 0).length;
  const clean = rows.length - silent;
  const keyCount = (r: Row) => (r.keys || []).length;

  return (
    <section className="panel mt-16">
      <header className="panel-head">
        <div>
          <h3>ما يعرفه كل جهاز</h3>
          <p>آخر بلاغ من كل تِل: قيمة كل مفتاح ومن أين جاءت، وهل وصلته فعلًا. الجهاز اللي على الافتراضي أو اللي مفيهوش بلاغ بيبان أحمر.</p>
        </div>
        <button type="button" className="secondary-action" onClick={() => void load()} disabled={loading}>{loading ? 'جارٍ التحديث…' : 'تحديث'}</button>
      </header>

      {error && <div className="inline-error" role="alert">{error}</div>}

      <div className="stat-grid mb-12">
        <div className="metric-card"><div className="metric-top"><span>أجهزة بتبلّغ</span></div><b>{rows.length}</b></div>
        <div className="metric-card"><div className="metric-top"><span>مفاتيح صامتة</span></div><b style={{ color: silent ? 'var(--danger, #b42318)' : undefined }}>{silent}</b></div>
        <div className="metric-card"><div className="metric-top"><span>سليمة</span></div><b>{clean}</b></div>
      </div>

      {rows.length === 0 && !loading && (
        <div className="inline-error" role="alert">لا يوجد أي جهاز أرسل بلاغ إعدادات. أي تِل شغّال دلوقتي بيلعب بقيم افتراضية ومحدش عارف.{registered > 0 ? ` فيه ${registered} جهاز مسجّل ونشط في «أجهزة الفروع (المزامنة)» ومبعتش بلاغ — التسجيل مش بلاغ.` : ''}</div>
      )}

      <table className="pro-table">
        <thead><tr><th>الجهاز</th><th>الفرع</th><th>آخر مزامنة</th><th>آخر تحميل كامل</th><th>مفاتيح</th><th>الحالة</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => {
            const silentKeys = r.silent_keys || [];
            const defaults = (r.keys || []).filter((k) => k?.source === 'office_default').length;
            const state = silentKeys.length ? { label: `صامت (${silentKeys.length})`, cls: 'state red' }
              : defaults ? { label: `على الافتراضي (${defaults})`, cls: 'state amber' } : { label: 'سليم', cls: 'state green' };
            return (
              <tr key={r.device_id} className={silentKeys.length ? 'row-alert' : undefined}>
                <td dir="ltr"><b>{r.device_id}</b></td>
                <td>{(r.branch_id && branches[r.branch_id]) || '—'}</td>
                <td>{when(r.last_sync_at)}</td>
                <td>{when(r.last_bootstrap_at)}{r.from_bootstrap ? ' (من التحميل الكامل)' : ''}</td>
                <td>{keyCount(r)}</td>
                <td><span className={state.cls}>{state.label}</span><div style={{ fontSize: 12, opacity: 0.7 }}>بلّغ {when(r.received_at)}{r.app_version ? ` · ${r.app_version}` : ''}</div></td>
                <td><button type="button" className="table-action" onClick={() => setOpen(open === r.device_id ? null : r.device_id)}>{open === r.device_id ? 'إغلاق' : 'التفاصيل'}</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {open && (() => {
        const r = rows.find((x) => x.device_id === open);
        if (!r) return null;
        const silentKeys = r.silent_keys || [];
        return (
          <div className="mt-12">
            {silentKeys.length > 0 && (
              <div className="inline-error" role="alert">الجهاز {r.device_id} مش واصل له: {silentKeys.join('، ')}. أي مفتاح هنا شغّال على قيمة مش من المكتب.</div>
            )}
            <table className="pro-table">
              <thead><tr><th>المفتاح</th><th>القيمة الفعلية</th><th>المصدر</th><th>الإصدار</th><th>وصل امتى</th></tr></thead>
              <tbody>
                {(r.keys || []).slice().sort((a, b) => a.key.localeCompare(b.key)).map((v) => {
                  const src = SOURCE[v?.source || 'never_received'] || SOURCE.never_received;
                  return (
                    <tr key={v.key} className={src.cls === 'state red' ? 'row-alert' : undefined}>
                      <td dir="ltr">{v.key}</td>
                      <td dir="ltr">{v.effective === null || v.effective === undefined ? '—' : v.effective}</td>
                      <td><span className={src.cls}>{src.label}</span></td>
                      <td>{v.version ?? '—'}</td>
                      <td>{when(v.receivedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })()}
    </section>
  );
}
