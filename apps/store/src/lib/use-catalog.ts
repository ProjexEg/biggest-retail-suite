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
  useEffect(() => {
    const base = getPublicApiBase();
    if (!base) { setLoading(false); if (!initial?.live) setError('المتجر غير مربوط بخدمة البيانات السحابية. أضف رابط API إلى إعدادات المتجر.'); return; }
    const controller = new AbortController();
    fetch(`${base}/v1/store/catalog`, { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || body.error || `تعذر تحميل المنتجات (${response.status})`);
        setProducts(normalizeProducts(body.products));
        setCategories(normalizeCategories(body.categories));
        setLive(true); setError('');
      })
      .catch(reason => { if (reason?.name !== 'AbortError' && !initial?.live) setError(reason instanceof Error ? reason.message : 'تعذر الاتصال ببيانات المتجر.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [initial?.live]);
  return { products, categories, live, loading, error };
}
