'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { Panel } from './dashboard-panels';
import { readBack, UNCONFIRMED } from '@/lib/read-back';

type CatalogRow = {
  kind: string;
  group_ar: string;
  label_ar: string;
  hint_ar: string;
  enabled: boolean;
  sort_order: number;
};

export default function NotificationSettings({ db }: { db: any }) {
  const [rows, setRows] = useState<CatalogRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await db.rpc('notification_catalog');
    if (loadError) { setError(loadError.message); setRows([]); return; }
    setRows((data || []) as CatalogRow[]);
  }, [db]);

  useEffect(() => { load(); }, [load]);

  const toggle = async (row: CatalogRow) => {
    const next = !row.enabled;
    setBusy(row.kind);
    setError('');
    setRows((current) => (current || []).map((item) => (item.kind === row.kind ? { ...item, enabled: next } : item)));
    const { error: saveError } = await db.rpc('set_notification_setting', { p_kind: row.kind, p_enabled: next });
    if (saveError) { setError(saveError.message); await load(); setBusy(null); return; }
    // The switch is drawn from the stored flag, not from the click: it used to stay flipped on screen while the row
    // still held the old answer, so the next notification arrived exactly as before.
    const { row: saved, error: readError } = await readBack(db, 'notification_settings', { event_kind: row.kind }, 'event_kind,enabled');
    if (readError) setError(UNCONFIRMED);
    else if (!saved) setError('الإعداد مش محفوظ: مفيش صف للإشعار ده. أعد المحاولة بعد تحديث الصفحة.');
    else if (saved.enabled !== next) { setError(`الإعداد ما اتغيّرش: الصف لسه بيقول ${saved.enabled ? 'مفعّل' : 'مقفول'}. حدّث الصفحة وتحقق.`); await load(); }
    setBusy(null);
  };

  const groups: { name: string; items: CatalogRow[] }[] = [];
  for (const row of rows || []) {
    const last = groups[groups.length - 1];
    if (last && last.name === row.group_ar) last.items.push(row);
    else groups.push({ name: row.group_ar, items: [row] });
  }

  const offCount = (rows || []).filter((row) => !row.enabled).length;

  return (
    <>
      {error && <div className="notice error">{error}</div>}
      <div className="report-banner">
        <Bell size={16} />
        <div>
          <b>إشعارات النظام</b>
          <small>
            كل مفتاح يتحكم في نوع حدث واحد. اللي مقفول مش هيوصلك عنه إشعار خالص — لا في الجرس ولا في القائمة.
            {offCount > 0 ? ` المقفول دلوقتي: ${offCount}.` : ' كله شغال دلوقتي.'}
          </small>
        </div>
      </div>
      {rows === null && <div className="loading-line"><span />بنجيب إعدادات الإشعارات…</div>}
      {groups.map((group) => (
        <Panel key={group.name} title={group.name} sub={`${group.items.filter((item) => item.enabled).length} من ${group.items.length} شغال`}>
          <div className="notif-list">
            {group.items.map((row) => (
              <div className="notif-row" key={row.kind}>
                <span className="notif-text">
                  <b>{row.label_ar}</b>
                  <small>{row.hint_ar}</small>
                </span>
                <button
                  type="button"
                  role="switch"
                  className={`notif-switch${row.enabled ? ' on' : ''}`}
                  aria-checked={row.enabled}
                  aria-pressed={row.enabled}
                  aria-label={`إشعار: ${row.label_ar}`}
                  disabled={busy === row.kind}
                  onClick={() => toggle(row)}
                >
                  <span>{row.enabled ? <Bell size={12} /> : <BellOff size={12} />}</span>
                </button>
              </div>
            ))}
          </div>
        </Panel>
      ))}
    </>
  );
}
