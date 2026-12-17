'use client';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import { useCatalog } from '@/lib/use-catalog';
import { ProductCard } from './product-card';
import { normalizeArabic, formatNumber, searchScore } from '@/lib/catalog';
import { EmptyState } from './empty-state';
import type { Product, StoreCategory } from '@/lib/catalog';

export function CatalogView({ title = 'كل القطع', subtitle = 'تسوق ملابس رجالي بمقاسات كبيرة من BIGGEST.', initialCategory = '', initialQuery = '', mode = 'all', initial, headingExtra }: { title?: string; subtitle?: string; initialCategory?: string; initialQuery?: string; mode?: 'all'|'new'; initial?: { products: Product[]; categories: StoreCategory[]; live: boolean }; headingExtra?: ReactNode }) {
  const { products, categories, live, loading, error, retry } = useCatalog(initial);
  const [query, setQuery] = useState(initialQuery);
  // The page is prerendered now, so the search term comes from the address bar on the client instead of from
  // the server: /shop?q=hoodie and /search?q=hoodie still open with that term filled in and filtered.
  useEffect(() => {
    if (initialQuery) return;
    const fromUrl = new URLSearchParams(window.location.search).get('q');
    if (fromUrl) setQuery(fromUrl);
  }, [initialQuery]);
  const [category, setCategory] = useState(initialCategory);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [sort, setSort] = useState('featured');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const categoryOptions = ['الكل', ...Array.from(new Set(categories.map(c => c.name))).filter(name => products.some(product => product.category === name || product.categorySlug === name))];
  const sizeOptions = Array.from(new Set(products.flatMap(product => product.variants.map(variant => variant.size).filter(Boolean)))).sort((a,b) => a.localeCompare(b, 'en', {numeric:true}));
  const colorOptions = Array.from(new Set(products.flatMap(product => product.variants.map(variant => variant.color).filter(Boolean)))).sort((a,b) => a.localeCompare(b, 'ar'));
  const needle = normalizeArabic(query);
  const visible = useMemo(() => {
    // The SKU and the size are searchable too: a printed label carries the SKU, so scanning or typing it must land on
    // the piece it is stuck on, not on an empty page.
    // Ranked and forgiving: exact code or name first, then word prefixes, then near-misses that read as typos.
    // A query that matches nothing scores 0 everywhere, so it returns an empty list, not the whole catalogue.
    let rows = needle
      ? products.map(p => ({ p, score: searchScore(query, p) })).filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, 'ar')).slice(0, 60).map(row => row.p)
      : products.slice();
    if (category && category !== 'الكل') rows = rows.filter(p => p.category === category || p.categorySlug === category);
    if (selectedSize) rows = rows.filter(p => p.variants.some(variant => variant.size === selectedSize));
    if (selectedColor) rows = rows.filter(p => p.variants.some(variant => variant.color === selectedColor));
    if (mode === 'new') rows = rows.filter(p => p.isNewArrival);
    if (minPrice) rows = rows.filter(p => p.priceMinor >= Number(minPrice) * 100);
    if (maxPrice) rows = rows.filter(p => p.priceMinor <= Number(maxPrice) * 100);
    if (sort === 'price-low') rows = [...rows].sort((a,b) => a.priceMinor - b.priceMinor);
    if (sort === 'price-high') rows = [...rows].sort((a,b) => b.priceMinor - a.priceMinor);
    if (sort === 'name') rows = [...rows].sort((a,b) => a.name.localeCompare(b.name, 'ar'));
    return rows;
  }, [products, query, category, selectedSize, selectedColor, mode, minPrice, maxPrice, sort]);
  // A collection page starts with its own category applied; that is the page, not a filter the customer chose.
  const noFiltersActive = !query.trim() && !selectedSize && !selectedColor && !minPrice && !maxPrice && (!category || category === 'الكل' || category === initialCategory);
  return <main className="catalog-page" dir="rtl">
    <div className="catalog-breadcrumb"><a href="/">الرئيسية</a><span>/</span><span>{title}</span></div>
    <section className="catalog-heading"><div><span className="fashion-kicker">THE BIGGEST COLLECTION</span><h1>{title}</h1><p>{subtitle}</p></div><div className="catalog-heading-note"><b>{formatNumber(visible.length)}</b><span>قطعة مختارة</span></div></section>
    {headingExtra}
    <div className="catalog-toolbar"><div className="catalog-search"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="ابحث…"/></div><label className="catalog-select"><SlidersHorizontal size={16}/><select value={sort} onChange={e => setSort(e.target.value)} aria-label="ترتيب المنتجات"><option value="featured">ترتيب مقترح</option><option value="price-low">السعر: الأقل أولًا</option><option value="price-high">السعر: الأعلى أولًا</option><option value="name">الاسم</option></select></label></div>
    <button type="button" className="filters-toggle" onClick={() => setFiltersOpen(true)}><SlidersHorizontal size={15}/> تصفية</button>{filtersOpen && <div className="filters-backdrop" onClick={() => setFiltersOpen(false)}/>}
    <div className="catalog-layout"><aside className={`catalog-filters ${filtersOpen ? 'open' : ''}`}><h3>تصفية المنتجات</h3><button type="button" className="filters-done" onClick={() => setFiltersOpen(false)}>عرض النتائج</button><div className="filter-group"><b>التصنيف</b>{categoryOptions.map(c => <button className={(category || 'الكل') === c ? 'active' : ''} key={c} onClick={() => setCategory(c === 'الكل' ? '' : c)}>{c}</button>)}</div>{sizeOptions.length > 0 && <div className="filter-group"><b>المقاس</b><div className="filter-pill-list">{sizeOptions.map(size => <button type="button" key={size} className={selectedSize === size ? 'filter-pill active' : 'filter-pill'} onClick={() => setSelectedSize(selectedSize === size ? '' : size)}>{size}</button>)}</div></div>}{colorOptions.length > 0 && <div className="filter-group"><b>اللون</b><div className="filter-pill-list">{colorOptions.map(color => <button type="button" key={color} className={selectedColor === color ? 'filter-pill active' : 'filter-pill'} onClick={() => setSelectedColor(selectedColor === color ? '' : color)}>{color}</button>)}</div></div>}<div className="filter-group"><b>السعر (جنيه)</b><div className="price-range"><input type="number" min="0" placeholder="من" value={minPrice} onChange={e => setMinPrice(e.target.value)}/><input type="number" min="0" placeholder="إلى" value={maxPrice} onChange={e => setMaxPrice(e.target.value)}/></div></div><button className="filter-reset" onClick={() => { setQuery(''); setCategory(''); setSelectedSize(''); setSelectedColor(''); setMinPrice(''); setMaxPrice(''); setSort('featured'); }}>مسح التصفية</button></aside>
      <section className="catalog-results"><div className="catalog-results-top"><span>{formatNumber(visible.length)} نتيجة</span><span className={live ? 'catalog-live' : 'catalog-preview'}>{live ? 'الأسعار والمقاسات محدّثة' : 'تعذر تحميل الأسعار والمقاسات دلوقتي'}</span></div>
        {loading && <div className="catalog-loading">جارٍ تحديث المنتجات…</div>}
        {!live && error && <div className="catalog-notice" role="alert">{error} <button className="fashion-button outline" type="button" onClick={retry} disabled={loading}>إعادة المحاولة</button></div>}
        {!loading && !live && error && !visible.length ? null : visible.length ? <div className="fashion-product-grid">{visible.map((p,i) => <ProductCard key={p.id} product={p} index={i} variantId={needle ? p.variants.find(v => normalizeArabic(v.sku) === needle)?.id : undefined}/>)}</div> : noFiltersActive ? <EmptyState icon={<Search size={26}/>} title="لا توجد قطع هنا بعد" description="هذا التصنيف لا يحتوي على قطع منشورة حاليًا. تصفّح كل المنتجات، أو عد قريبًا بعد نزول الجديد." action={<a className="fashion-button dark" href="/shop">تصفح كل المنتجات</a>}/> : <EmptyState icon={<Search size={26}/>} title="لا توجد نتائج مطابقة" description="لم نجد قطعًا تطابق البحث أو عوامل التصفية المختارة. جرّب كلمة أخرى أو أزل التصفية لعرض كل المنتجات." action={<button type="button" className="fashion-button dark" onClick={() => { setQuery(''); setCategory(''); setSelectedSize(''); setSelectedColor(''); setMinPrice(''); setMaxPrice(''); setSort('featured'); }}>مسح كل عوامل التصفية</button>}/>}
      </section>
    </div>
  </main>;
}
