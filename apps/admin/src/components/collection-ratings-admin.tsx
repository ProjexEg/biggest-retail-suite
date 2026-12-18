'use client';

import { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/**
 * Collection ratings in the admin: how many each collection has, and the ability to hide one.
 * Hiding is a server function that also writes an audit row, so the decision is traceable.
 */
type Summary = { category_id: string; slug: string; name: string; rating_count: number; rating_avg: number | null; hidden_count: number };
type Rating = { id: string; rating: number; comment: string | null; display_name: string | null; hidden: boolean; created_at: string; categories?: { name?: string } };

export function CollectionRatingsAdmin({ db }: { db: any }) {
  const [summary, setSummary] = useState<Summary[]>([]);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [summaryResult, ratingsResult] = await Promise.all([
      db.rpc('collection_rating_summary', {}),
      db.from('collection_ratings').select('id,rating,comment,display_name,hidden,created_at,categories(name)').order('created_at', { ascending: false }).limit(50),
    ]);
    if (summaryResult.error) { setError(summaryResult.error.message); return; }
    if (ratingsResult.error) { setError(ratingsResult.error.message); return; }
    setError(''); setSummary(summaryResult.data || []); setRatings(ratingsResult.data || []);
  }, [db]);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (rating: Rating) => {
    setBusy(true); setError('');
    const { error: rpcError } = await db.rpc('set_collection_rating_hidden', { p_id: rating.id, p_hidden: !rating.hidden });
    if (rpcError) setError(rpcError.message.includes('FORBIDDEN') ? 'ليست لديك صلاحية إخفاء التقييمات.' : 'تعذر تحديث التقييم. أعد المحاولة بعد قليل.'); else await load();
    setBusy(false);
  };

  return <div className="editor-block" style={{ marginTop: 18 }}>
    <div className="block-head"><b>تقييمات التجميعات</b><button type="button" className="secondary-action" onClick={() => void load()} disabled={busy}>تحديث</button></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {!error && summary.length > 0 && <div className="table-scroll"><table className="pro-table"><thead><tr><th>التجميعة</th><th>التقييمات</th><th>المتوسط</th><th>مخفية</th></tr></thead><tbody>
      {summary.map((row) => <tr key={row.category_id}><td>{row.name}</td><td>{Number(row.rating_count)}</td><td>{row.rating_avg == null ? '—' : Number(row.rating_avg).toFixed(1)}</td><td>{Number(row.hidden_count)}</td></tr>)}
    </tbody></table></div>}
    {!error && !summary.length && <p className="form-hint">لا توجد تجميعات بعد.</p>}
    {ratings.length > 0 && <div style={{ marginTop: 12 }}>
      <b style={{ fontSize: 13 }}>آخر التقييمات</b>
      <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid', gap: 8 }}>
        {ratings.map((row) => <li key={row.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #eee', paddingTop: 8 }}>
          <span style={{ minWidth: 90 }}>{row.categories?.name || '—'}</span>
          <span>{'★'.repeat(row.rating)}<span style={{ color: '#ccc' }}>{'★'.repeat(5 - row.rating)}</span></span>
          <span style={{ flex: 1, minWidth: 160, fontSize: 12, color: '#444' }}>{row.comment || '—'}</span>
          <span style={{ fontSize: 11, color: '#888' }}>{row.display_name || 'عميل'}</span>
          <button type="button" className="secondary-action" disabled={busy} onClick={() => void toggle(row)}>{row.hidden ? <><Eye size={14} /> إظهار</> : <><EyeOff size={14} /> إخفاء</>}</button>
        </li>)}
      </ul>
    </div>}
  </div>;
}
