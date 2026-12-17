'use client';
import { useEffect, useState } from 'react';
import { normalizeCategories, normalizeProducts, Product, StoreCategory } from './catalog';
import { getPublicApiBase } from './store-env';

type InitialCatalog = { products?: Product[]; categories?: StoreCategory[]; live?: boolean };
export function useCatalog(initial?: InitialCatalog) {
  const [products, setProducts] = useState<Product[]>(initial?.products || []);
  const [categories, setCategories] = useState<StoreCategory[]>(initial?.categories || []);
  const [live, setLive] = useState(!!initial?.live);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');
  const [attempt,setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);
  useEffect(() => {
    const base = getPublicApiBase();
    setLoading(!initial?.live);setError('');
    if (!base) { setLoading(false); if (!initial?.live) { console.error('[store] catalog base unavailable'); setError('المنتجات مش متاحة حاليًا. أعد المحاولة بعد قليل.'); } return; }
    const controller = new AbortController();
    fetch(`${base}/v1/store/catalog`, { signal: AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]), headers: { accept: 'application/json' } })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(body.products)) throw new Error(`CATALOG_HTTP_${response.status}`);
        setProducts(normalizeProducts(body.products));
        setCategories(normalizeCategories(body.categories));
        setLive(true); setError('');
      })
      .catch(reason => { if (!controller.signal.aborted && !initial?.live) { console.error('[store] catalog unavailable',reason); setError('تعذر تحميل المنتجات. تحقق من اتصال الإنترنت وأعد المحاولة.'); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [initial?.live,attempt]);
  return { products, categories, live, loading, error, retry };
}
