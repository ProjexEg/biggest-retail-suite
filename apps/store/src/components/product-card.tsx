'use client';
import Image from 'next/image';
import Link from 'next/link';
import { Heart, ArrowUpLeft } from 'lucide-react';
import { Product, money, moneyNumber, currencyLabelOf, discountPercent, formatNumber, savingMinor } from '@/lib/catalog';
import { useStore } from './store-provider';
import styles from './offers.module.css';

export function ProductCard({ product, index = 0, variantId }: { product: Product; index?: number; variantId?: string }) {
  // A label carries one size: when the search matched that exact SKU, every link on the card opens that size preselected.
  const href = `/products/${encodeURIComponent(product.slug)}${variantId ? `?variant=${encodeURIComponent(variantId)}` : ''}`;
  const { wishlist, toggleWishlist } = useStore();
  const saved = wishlist.includes(product.id);
  const image = product.images[0];
  // Distinct sizes, not variant rows: a model carrying two SKUs for one size used to advertise twice the sizes it has.
  const availableVariants = new Set(product.variants.filter(variant => (variant.available || 0) > 0).map(variant => variant.size)).size;
  // The discount is read from the two prices the customer can see, so the badge and the struck price can never disagree.
  const off = discountPercent(product.priceMinor, product.compareAtMinor);
  const savedMinor = savingMinor(product.priceMinor, product.compareAtMinor);
  return <article className="fashion-product-card" style={{ ['--card-index' as any]: index }}>
    <div className="fashion-product-image"><Link href={href}><Image src={image} alt={product.name} fill sizes="(max-width:760px) 50vw, 25vw" priority={index < 4} loading={index < 4 ? 'eager' : 'lazy'} style={{objectFit:'contain'}}/></Link>
      {off > 0 ? <span className={styles.badge}>خصم {formatNumber(off)}%</span> : product.badge && <span className="fashion-product-badge">{product.badge}</span>}
      <button className={`fashion-wishlist ${saved ? 'saved' : ''}`} onClick={() => toggleWishlist(product.id)} aria-label={saved ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}><Heart size={18} fill={saved ? 'currentColor' : 'none'}/></button>
      <Link className="fashion-quick-link" href={href}>عرض التفاصيل <ArrowUpLeft size={15}/></Link>
    </div>
    <div className="fashion-product-info"><span>{product.category}</span><Link href={href} className="fashion-product-name">{product.name}</Link><div className="fashion-product-price"><b>{money(product.priceMinor)}</b>{off > 0 && <><del>{moneyNumber(Number(product.compareAtMinor))}</del> {currencyLabelOf()}</>}</div>{off > 0 && <div className={styles.save}>وفّر {money(savedMinor)}</div>}<small>{availableVariants > 0 ? `${availableVariants} ${availableVariants === 1 ? 'مقاس متاح' : 'مقاسات متاحة'}` : 'غير متاح حاليًا'}</small></div>
  </article>;
}
