'use client';

import { useCallback, useEffect, useState } from 'react';
import { Star, Check } from 'lucide-react';

/**
 * Ratings for one collection: the average next to the title, a compact form to rate it,
 * and the ratings themselves. One rating per visitor per collection; rating again edits it.
 */
type Item = { rating: number; comment: string | null; display_name: string | null; created_at: string };
export type RatingsData = { count: number; average: number; items: Item[] };

const when = (value: string) => new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium' }).format(new Date(value));

export function CollectionRatings({ slug, initial }: { slug: string; initial: RatingsData }) {
  const [data, setData] = useState<RatingsData>(initial);
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/collection-ratings?slug=${encodeURIComponent(slug)}`, { cache: 'no-store' });
    if (response.ok) setData(await response.json());
  }, [slug]);

  useEffect(() => { setData(initial); }, [initial]);

  const submit = async () => {
    setError(''); setMessage('');
    if (!rating) { setError('اختار عدد النجوم الأول.'); return; }
    setBusy(true);
    try {
      const response = await fetch('/api/collection-ratings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, rating, comment: comment.trim() || null, name: name.trim() || null }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const code = result.error;
        if (response.status >= 500) console.error('[store] rating submit failed',{status:response.status,code});
        setError(code === 'RATE_LIMITED' ? 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.' : code === 'INVALID_RATING' ? 'اختار من نجمة لخمس نجوم ثم أرسل تقييمك.' : 'تعذر إرسال تقييمك. أعد المحاولة بعد قليل.');
        return;
      }
      setMessage('شكرًا! تقييمك ظهر.');
      setOpen(false);
      try { await refresh(); } catch (reason) { console.error('[store] ratings refresh failed',reason); }
    } catch (reason) {
      console.error('[store] rating request failed',reason);
      setError('تعذر الاتصال بخدمة التقييمات. تحقق من اتصال الإنترنت وأعد المحاولة.');
    } finally { setBusy(false); }
  };

  const stars = (value: number, size = 16) => Array.from({ length: 5 }, (_, index) => (
    <Star key={index} size={size} fill={index < Math.round(value) ? 'currentColor' : 'none'} />
  ));

  return <section className="collection-ratings" aria-label="تقييمات التجميعة">
    <div className="collection-ratings-head">
      <div className="collection-rating-score">
        {data.count ? <>
          <span className="collection-rating-stars" aria-hidden>{stars(data.average, 18)}</span>
          <b>{data.average.toFixed(1)}</b>
          <span className="collection-rating-count">({data.count} تقييم)</span>
        </> : <span className="collection-rating-empty">لسه مفيش تقييمات — كن أول واحد يقيّمها.</span>}
      </div>
      <button type="button" className="fashion-button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <Star size={16} /> {data.count ? 'قيّم أو عدّل تقييمك' : 'قيّم التجميعة'}
      </button>
    </div>

    {open && <div className="collection-rating-form">
      <div className="collection-rating-picker" role="radiogroup" aria-label="عدد النجوم">
        {[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" role="radio" aria-checked={rating === value} aria-label={`${value} من 5`}
          onMouseEnter={() => setHover(value)} onMouseLeave={() => setHover(0)} onClick={() => setRating(value)}
          className={value <= (hover || rating) ? 'is-on' : ''}>{stars(value, 22).slice(value - 1, value)}</button>)}
      </div>
      <label>اسمك (اختياري)<input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} placeholder="اسم يظهر مع تقييمك" /></label>
      <label>تعليق قصير (اختياري)<textarea value={comment} maxLength={280} rows={3} onChange={(event) => setComment(event.target.value)} placeholder="إيه اللي عجبك في التجميعة؟" /></label>
      <div className="collection-rating-actions">
        <button type="button" className="fashion-button dark" disabled={busy} onClick={submit}>{busy ? 'جارٍ الإرسال…' : 'أرسل التقييم'}</button>
        <small>{comment.length}/280</small>
      </div>
      {error && <p className="collection-rating-error" role="alert">{error}</p>}
    </div>}

    {message && <p className="collection-rating-ok" role="status"><Check size={14} /> {message}</p>}

    {data.items.length > 0 && <ul className="collection-rating-list">
      {data.items.map((item, index) => <li key={`${item.created_at}-${index}`}>
        <div className="collection-rating-item-head">
          <span className="collection-rating-stars" aria-label={`${item.rating} من 5`}>{stars(item.rating, 14)}</span>
          <b>{item.display_name || 'عميل'}</b>
          <small>{when(item.created_at)}</small>
        </div>
        {item.comment && <p>{item.comment}</p>}
      </li>)}
    </ul>}
  </section>;
}

/** Save a collection on this device. There are no customer accounts yet, and the copy says so. */
const KEY = 'biggest-saved-collections-v1';
export function SaveCollection({ slug, title }: { slug: string; title: string }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    try { const list = JSON.parse(localStorage.getItem(KEY) || '[]'); setSaved(Array.isArray(list) && list.some((item: any) => item?.slug === slug)); } catch { /* first visit */ }
  }, [slug]);
  const toggle = () => {
    try {
      const list: Array<{ slug: string; title: string }> = JSON.parse(localStorage.getItem(KEY) || '[]');
      const next = saved ? list.filter((item) => item?.slug !== slug) : [...list.filter((item) => item?.slug !== slug), { slug, title }];
      localStorage.setItem(KEY, JSON.stringify(next));
      setSaved(!saved);
    } catch { /* storage unavailable: the button does nothing rather than lying */ }
  };
  return <div className="save-collection">
    <button type="button" className={`fashion-button ${saved ? 'dark' : ''}`} onClick={toggle} aria-pressed={saved}>
      <Star size={16} fill={saved ? 'currentColor' : 'none'} /> {saved ? 'محفوظة عندك' : 'أضفها عندي'}
    </button>
    <small>محفوظة على الجهاز ده — لسه مفيش حسابات عملاء، فمش بتتنقل معاك لجهاز تاني.</small>
  </div>;
}
