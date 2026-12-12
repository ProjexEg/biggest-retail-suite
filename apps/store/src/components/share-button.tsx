'use client';

import { useState } from 'react';
import { Share2, Check } from 'lucide-react';

/**
 * Share the canonical link of the page the customer is on. Uses the phone's share sheet when it
 * exists, otherwise copies the link and says so. The URL is always the clean canonical one, so the
 * link that travels is the link that works.
 */
export function ShareButton({ path, title, label = 'شارك' }: { path: string; title: string; label?: string }) {
  const [done, setDone] = useState(false);
  const share = async () => {
    const url = new URL(path, window.location.origin).toString();
    try {
      if (navigator.share) { await navigator.share({ title, url, text: title }); setDone(true); }
      else if (navigator.clipboard) { await navigator.clipboard.writeText(url); setDone(true); }
      else { window.prompt('انسخ الرابط:', url); }
    } catch { /* the customer cancelled the share sheet: nothing to report */ }
    window.setTimeout(() => setDone(false), 2500);
  };
  return <button type="button" className="fashion-button share-button" onClick={share} aria-label={`${label}: ${title}`}>
    {done ? <Check size={16} /> : <Share2 size={16} />} {done ? 'تم النسخ' : label}
  </button>;
}
