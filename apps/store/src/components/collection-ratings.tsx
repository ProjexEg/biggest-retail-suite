'use client';

import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';

// The ratings and reviews block that used to sit beside every collection is gone from the store: the shop does not use
// them, and the boxes were noise on every item page. Only the save-on-this-device button lives here now.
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
