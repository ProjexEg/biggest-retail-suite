'use client';

import { useDismissable } from '@/lib/dismissable';
import { withSessionRetry } from '@/lib/supabase-call';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Bell, Check, CheckCheck, RotateCcw } from 'lucide-react';
import { fmt, fmtDateTime } from '@/lib/format';
import { friendlyDbError } from '@/lib/errors';

type Item = {
  id: string; kind: string; severity: 'info' | 'warning' | 'critical'; title: string; body: string | null;
  entity: string | null; entity_id: string | null; link_module: string | null; created_at: string; read_at: string | null; archived_at: string | null;
};
type Tab = 'all' | 'unread' | 'archived';

// Every role that reads the bell: the online manager watches waiting orders, the stock keeper and the branch watch
// stock and devices, and the office watches everything.
// The roles run_system_checks answers for, and it has to match the function's own guard: online_manager was in the
// list while the function refuses that role with FORBIDDEN, so every online account paid a failed request and a red
// console line eight seconds after opening the console, for a call nothing on the page depends on.
const CHECK_ROLES = ['super_admin', 'admin', 'stock_keeper', 'branch'];
const when = (v: string) => fmtDateTime(v);

export default function NotificationBell({ db, role, validModules, onNavigate }: {
  db: any; role: string; validModules: string[]; onNavigate: (moduleKey: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [shown, setShown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The bell used its own outside-click and Escape handlers. It uses the shared one now, so every click-open surface in
  // the console behaves the same way and the next menu cannot be written without it.
  const box = useDismissable<HTMLDivElement>({ open, onClose: () => setOpen(false) });

  const refreshCount = useCallback(async () => {
    if (!db) return;
    const { data, error: e } = await withSessionRetry(db, () => db.rpc('unread_notification_count'));
    if (!e && typeof data === 'number') setUnread(data);
  }, [db]);

  // The list is read a page at a time, newest first. It used to ask for the newest 40 and stop, so once the shop had
  // more than that the rest were unreachable from the bell — real notifications nobody could open. The server caps one
  // call at 100 rows, so paging is by offset rather than by asking for a bigger and bigger page.
  const PAGE = 40;
  const refreshList = useCallback(async (offset: number) => {
    if (!db) return;
    setLoading(true); setError('');
    const { data, error: e } = await db.rpc('my_notifications', { p_limit: PAGE, p_offset: offset, p_unread_only: tab === 'unread', p_archived: tab === 'archived' });
    if (e) setError(friendlyDbError(e.message));
    else {
      const page = (data || []) as typeof items;
      setItems((current) => offset === 0 ? page : [...current, ...page]);
      setShown(offset === 0 ? page.length : offset + page.length);
    }
    setLoading(false);
  }, [db, tab]);

  // periodic server-side checks (stock, stale devices, backups, waiting orders, open attendance) at most once an hour per browser
  useEffect(() => {
    if (!db || !CHECK_ROLES.includes(role)) { void refreshCount(); return; }
    let cancelled = false;
    (async () => {
      // The badge first, the checks after: run_system_checks is the heaviest call the console makes, and it used to
      // hold the badge (and the screen behind it) on every cold session. Nothing on the page depends on it, so it waits
      // eight seconds - by then the person is looking at a drawn screen, and the answer lands quietly.
      if (!cancelled) void refreshCount();
      try {
        const last = Number(window.sessionStorage.getItem('biggest.checks') || 0);
        if (Date.now() - last > 3_600_000) {
          await new Promise((r) => window.setTimeout(r, 8000));
          if (cancelled) return;
          await db.rpc('run_system_checks');
          window.sessionStorage.setItem('biggest.checks', String(Date.now()));
        }
      } catch { /* checks are best-effort */ }
    })();
    return () => { cancelled = true; };
  }, [db, role, refreshCount]);

  // live updates when Realtime is available, plus a 45-second poll as the fallback
  useEffect(() => {
    if (!db) return;
    let channel: any = null;
    try {
      channel = db.channel('notifications-feed').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, () => { void refreshCount(); if (open) void refreshList(0); }).subscribe();
    } catch { /* realtime not enabled: polling covers it */ }
    // A console left open in a background tab kept counting every forty-five seconds all day: 11117 calls in three
    // weeks for a badge nobody was looking at. The count is refreshed when the tab is looked at again instead.
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshCount();
    }, 45_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshCount(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      if (channel) { try { db.removeChannel(channel); } catch { /* ignore */ } }
    };
  }, [db, open, refreshCount, refreshList]);

  useEffect(() => { if (open) void refreshList(0); }, [open, tab, refreshList]);
  async function markRead(ids: string[] | null) {
    const { error: e } = await db.rpc('mark_notifications_read', { p_ids: ids });
    if (e) setError(friendlyDbError(e.message));
    await Promise.all([refreshCount(), refreshList(0)]);
  }
  async function archive(id: string, restore = false) {
    const { error: e } = await db.rpc('archive_notifications', { p_ids: [id], p_restore: restore });
    if (e) setError(friendlyDbError(e.message));
    await Promise.all([refreshCount(), refreshList(0)]);
  }
  async function openItem(item: Item) {
    if (!item.read_at) await db.rpc('mark_notifications_read', { p_ids: [item.id] });
    void refreshCount();
    if (item.link_module && validModules.includes(item.link_module)) { setOpen(false); onNavigate(item.link_module); } else void refreshList(0);
  }

  return (
    <div className="notif-wrap" ref={box}>
      <button type="button" className="top-icon notif-button" aria-label={`الإشعارات${unread ? ` — ${unread} غير مقروءة` : ''}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Bell size={18} />{unread > 0 && <span className="notif-badge">{unread > 99 ? '99+' : fmt(unread)}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="الإشعارات">
          <div className="notif-head"><b>الإشعارات</b>
            <button type="button" className="table-action" onClick={() => markRead(null)} disabled={unread === 0}><CheckCheck size={13} /> تحديد الكل كمقروء</button>
          </div>
          <div className="notif-tabs">
            {([['all', 'الكل'], ['unread', 'غير المقروءة'], ['archived', 'الأرشيف']] as [Tab, string][]).map(([k, label]) => <button key={k} type="button" className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>)}
          </div>
          {error && <div className="inline-error">{error}</div>}
          <div className="notif-list">
            {loading && items.length === 0 && <div className="loading-line"><span />جارٍ التحميل…</div>}
            {!loading && items.length === 0 && <div className="empty-row"><b>لا توجد إشعارات</b><small>ستظهر هنا الطلبات والموافقات وتنبيهات المخزون والحضور.</small></div>}
            {items.map((n) => (
              <article key={n.id} className={`notif-item ${n.read_at ? '' : 'unread'} ${n.severity}`}>
                <button type="button" className="notif-main" onClick={() => openItem(n)}>
                  <span className={`notif-dot ${n.severity}`} aria-hidden />
                  <span><b>{n.title}</b>{n.body && <small>{n.body}</small>}<em>{when(n.created_at)}</em></span>
                </button>
                <span className="notif-actions">
                  {!n.read_at && <button type="button" title="تحديد كمقروء" onClick={() => markRead([n.id])}><Check size={14} /></button>}
                  {tab === 'archived' ? <button type="button" title="استعادة" onClick={() => archive(n.id, true)}><RotateCcw size={14} /></button> : <button type="button" title="أرشفة" onClick={() => archive(n.id)}><Archive size={14} /></button>}
                </span>
              </article>
            ))}
            {!loading && items.length > 0 && items.length >= PAGE && items.length === shown && (
              <button type="button" className="table-action notif-more" onClick={() => void refreshList(items.length)}>عرض المزيد</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
