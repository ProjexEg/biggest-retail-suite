'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Heart, Minus, Plus } from 'lucide-react';
import { useCatalog } from '@/lib/use-catalog';
import { money, moneyNumber, currencyLabelOf, discountPercent, savingMinor, formatNumber } from '@/lib/catalog';
import styles from '@/components/offers.module.css';
import { useStore } from '@/components/store-provider';
import type { Product } from '@/lib/catalog';

// The picture column is the only part of the gallery that reacts to a click, so it is its own island:
// the rest of the page around it is server HTML that never needs to hydrate.
export function ProductMedia({ images, name, badge }: { images: string[]; name: string; badge?: string | null }) {
  const [imageIndex, setImageIndex] = useState(0);
  return <div className="product-detail-gallery">
    <div className="product-thumbs">{images.map((src, i) => <button key={src} className={imageIndex === i ? 'active' : ''} onClick={() => setImageIndex(i)}><img src={src} alt={`${name} ${i + 1}`} loading="lazy"/></button>)}</div>
    <div className="product-main-image"><Image src={images[imageIndex] || images[0]} alt={name} fill priority={imageIndex === 0} sizes="(max-width:760px) 100vw, 42vw" style={{ objectFit: 'contain' }}/><span>{badge || 'BIGGEST COLLECTION'}</span></div>
  </div>;
}

// Everything that changes with the chosen colour, size or quantity. It keeps the live availability
// refresh the page always had: the catalog is re-read once on mount, for this product only.
export function ProductBuyBox({ product, live: initialLive }: { product: Product; live: boolean }) {
  const { products, live } = useCatalog({ products: [product], categories: [], live: initialLive });
  const fresh = products.find(p => p.id === product.id) || product;
  const variants = fresh.variants || [];
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [notice, setNotice] = useState('');
  const { addToCart, wishlist, toggleWishlist } = useStore();
  const selected = variants.find(v => v.id === variantId) || variants.find(v => (v.available ?? 0) > 0) || variants[0];
  const colors = useMemo(() => Array.from(new Set(variants.map(v => v.color))), [variants]);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('variant');
    const exact = requested ? variants.find(variant => variant.id === requested) : undefined;
    if (exact) { setVariantId(exact.id); return; }
    if (selected && !variantId) setVariantId(selected.id);
  }, [product.id, variants, selected, variantId]);
  function selectVariant(id: string) {
    setVariantId(id); setQuantity(1);
    const url = new URL(window.location.href); url.searchParams.set('variant', id);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
  const saved = wishlist.includes(fresh.id);
  const availableColors = colors.filter(color => variants.some(v => v.color === color));
  const currentColor = selected?.color || availableColors[0];
  // Sizes read the way a person reads them: 3XL before 4XL, 44 before 46, S before M. Sorting them as text put 4XL
  // first and made the row look arbitrary.
  const sizeRank = (size: string): number => {
    const s = String(size || '').trim().toUpperCase();
    const xl = /^(\d*)XL$/.exec(s);
    if (xl) return 100 + (xl[1] ? Number(xl[1]) : 1);
    const letter: Record<string, number> = { 'XXS': 90, 'XS': 91, 'S': 92, 'M': 93, 'L': 94 };
    if (s in letter) return letter[s];
    const n = Number(s);
    if (!Number.isNaN(n) && s !== '') return n;
    return 500;
  };
  const sizes = variants.filter(v => !currentColor || v.color === currentColor).slice().sort((a, b) => sizeRank(a.size) - sizeRank(b.size) || String(a.size).localeCompare(String(b.size), 'en'));
  function chooseColor(color: string) {
    // Keep the size the customer already picked: each size can carry its own price, so jumping to another
    // size when the colour changes would show a price for a piece they did not choose.
    const inStock = (v: any) => v.available === undefined || v.available > 0;
    const match = variants.find(v => v.color === color && v.size === selected?.size && inStock(v))
      || variants.find(v => v.color === color && v.size === selected?.size)
      || variants.find(v => v.color === color && inStock(v))
      || variants.find(v => v.color === color);
    if (match) selectVariant(match.id);
  }
  function handleAdd() {
    if (!selected) { setNotice('هذا المنتج لا يحتوي على مقاسات متاحة للشراء.'); return; }
    const result = addToCart(fresh, selected, quantity);
    setNotice(result.ok ? 'تمت إضافة القطعة إلى الحقيبة.' : result.message || 'تعذر إضافة القطعة.');
  }
  // The price on screen is the chosen size's price, so the discount is read against that same number: a size with
  // its own price shows the discount it actually carries, not the model's.
  const shownPrice = selected?.priceMinor ?? fresh.priceMinor;
  const detailOff = discountPercent(shownPrice, fresh.compareAtMinor);
  return <>
    <div className="detail-price"><b>{money(shownPrice)}</b>{detailOff > 0 && <><del>{moneyNumber(Number(fresh.compareAtMinor))}</del> {currencyLabelOf()}</>}{detailOff > 0 && <span className={styles.detailBadge}>خصم {formatNumber(detailOff)}%</span>}</div>
    {detailOff > 0 && <p className={styles.detailSave}>وفّر {money(savingMinor(shownPrice, fresh.compareAtMinor))} عن السعر قبل الخصم</p>}
    <p className="detail-description">{fresh.description || 'قطعة مختارة بعناية لتكون جزءًا من إطلالتك اليومية.'}</p>
    <div className="detail-option-head"><b>اللون</b><span>{currentColor}</span></div>
    <div className="detail-colors">{availableColors.map(color => <button key={color} onClick={() => chooseColor(color)} className={currentColor === color ? 'active' : ''}>{color}</button>)}</div>
    <div className="detail-option-head"><b>المقاس</b><Link href="/size-guide">دليل المقاسات</Link></div>
    <div className="detail-sizes">{sizes.map(v => <button key={v.id} onClick={() => selectVariant(v.id)} className={`${selected?.id === v.id ? 'active' : ''} ${(live && (v.available || 0) <= 0) ? 'out' : ''}`} disabled={live && (v.available || 0) <= 0}>{v.size}</button>)}</div>
    <div className="detail-stock">{selected ? live ? (selected.available ? `متاح · ${selected.available} قطعة` : 'غير متوفر') : 'تظهر الكمية الفعلية بعد ربط المخزون' : 'غير متاح حاليًا'}</div>
    <div className="detail-buy-row">
      <div className="detail-quantity"><button aria-label="تقليل الكمية" onClick={() => setQuantity(q => Math.max(1, q - 1))}><Minus size={15} /></button><b aria-live="polite">{quantity}</b><button aria-label="زيادة الكمية" onClick={() => setQuantity(q => Math.min(selected?.available ?? 10, q + 1))} disabled={selected?.available !== undefined && quantity >= selected.available}><Plus size={15} /></button></div>
      <button className="fashion-button dark" onClick={handleAdd} disabled={!selected || (live && (selected.available || 0) <= 0)}>أضف إلى الحقيبة <ArrowLeft size={16} /></button>
      <button className={`detail-save ${saved ? 'active' : ''}`} onClick={() => toggleWishlist(fresh.id)} aria-label="المفضلة"><Heart fill={saved ? 'currentColor' : 'none'} /></button>
    </div>
    {notice && <div className="detail-notice">{notice}</div>}
  </>;
}
