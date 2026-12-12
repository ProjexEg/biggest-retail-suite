'use client';
import Link from 'next/link';
import { Heart, ArrowUpLeft } from 'lucide-react';
import { Product, money } from '@/lib/catalog';
import { useStore } from './store-provider';

export function ProductCard({ product, index = 0 }: { product: Product; index?: number }) {
  const { wishlist, toggleWishlist } = useStore();
  const saved = wishlist.includes(product.id);
  const image = product.images[0];
  const availableVariants = product.variants.filter(variant => (variant.available || 0) > 0).length;
  return <article className="fashion-product-card" style={{ ['--card-index' as any]: index }}>
    <div className="fashion-product-image"><Link href={`/products/${encodeURIComponent(product.slug)}`}><img src={image} alt={product.name} loading="lazy"/></Link>
      {product.badge && <span className="fashion-product-badge">{product.badge}</span>}
      <button className={`fashion-wishlist ${saved ? 'saved' : ''}`} onClick={() => toggleWishlist(product.id)} aria-label={saved ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}><Heart size={18} fill={saved ? 'currentColor' : 'none'}/></button>
      <Link className="fashion-quick-link" href={`/products/${encodeURIComponent(product.slug)}`}>عرض التفاصيل <ArrowUpLeft size={15}/></Link>
    </div>
    <div className="fashion-product-info"><span>{product.category}</span><Link href={`/products/${encodeURIComponent(product.slug)}`} className="fashion-product-name">{product.name}</Link><div className="fashion-product-price"><b>{money(product.priceMinor)}</b>{product.compareAtMinor && <del>{money(product.compareAtMinor)}</del>}</div><small>{availableVariants > 0 ? `${availableVariants} ${availableVariants === 1 ? 'خيار متاح' : 'خيارات متاحة'}` : 'غير متاح حاليًا'}</small></div>
  </article>;
}
