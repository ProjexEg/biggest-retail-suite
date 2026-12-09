'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Heart, Menu, Search, ShoppingBag, X, UserRound } from 'lucide-react';
import { useStore } from './store-provider';
import { useStorefront } from '@/lib/use-storefront';

const defaultNav = [
  { label: 'الرئيسية', href: '/' },
  { label: 'كل المنتجات', href: '/shop' },
  { label: 'المجموعات', href: '/collections' },
  { label: 'وصل حديثًا', href: '/new-arrivals' },
  { label: 'دليل المقاسات', href: '/size-guide' },
  { label: 'الفروع', href: '/branches' },
  { label: 'من BIGGEST', href: '/about' },
];
const safeHref = (href: string) => href.startsWith('/') && !href.startsWith('//') ? href : '#';
const safeHttps = (value?: string) => { try { const url = new URL(value || ''); return url.protocol === 'https:' ? url.toString() : ''; } catch { return ''; } };
const safeImage = (value?: string, fallback = '') => value && (safeHttps(value) || (value.startsWith('/') && !value.startsWith('//') ? value : '')) || fallback;

export function StoreHeader({ initial }: { initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  const { cartCount, wishlist } = useStore();
  const { config } = useStorefront(initial);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const brandName = config.brand?.name || 'BIGGEST';
  const baseLinks = config.navigation?.links?.length ? config.navigation.links : defaultNav;
  // the branches page is always reachable from the Navbar (the page itself explains when no branch is published yet)
  const links = baseLinks.some(item => item.href === '/branches') ? baseLinks : [...baseLinks, { label: 'الفروع', href: '/branches' }];
  function search() { const value = query.trim(); if (value) window.location.href = `/search?q=${encodeURIComponent(value)}`; }
  return <>
    <div className="store-announcement"><span>{config.homepage?.announcement || 'ملابس رجالي بمقاسات كبيرة — BIG & TALL'}</span><i/><span>اعرف مقاسك قبل الطلب من دليل المقاسات</span></div>
    <header className="store-header" dir="rtl">
      <button className="store-mobile-toggle" onClick={() => setMenuOpen(v => !v)} aria-label="فتح القائمة">{menuOpen ? <X/> : <Menu/>}</button>
      <Link href="/" className="store-logo"><img src={safeImage(config.brand?.logoUrl, '/brand/logo-black.png')} alt={brandName}/><span>{brandName}</span></Link>
      <nav className={`store-nav ${menuOpen ? 'is-open' : ''}`}>{links.map(item => <Link key={`${item.href}-${item.label}`} href={safeHref(item.href)} onClick={() => setMenuOpen(false)}>{item.label}</Link>)}</nav>
      <div className="store-tools">
        <button aria-label="بحث" onClick={() => setSearchOpen(v => !v)}><Search size={19}/></button>
        <Link aria-label="حسابي" href="/account"><UserRound size={19}/></Link>
        <Link aria-label="المفضلة" href="/wishlist" className="store-count-link"><Heart size={19}/><small>{wishlist.length}</small></Link>
        <Link aria-label="حقيبة التسوق" href="/cart" className="store-count-link"><ShoppingBag size={20}/><small>{cartCount}</small></Link>
      </div>
    </header>
    {searchOpen && <div className="store-search-bar" dir="rtl"><Search size={18}/><input autoFocus placeholder="ابحث باسم القطعة أو كود الموديل" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(); }}/><button onClick={search}>بحث</button><button aria-label="إغلاق البحث" onClick={() => setSearchOpen(false)}><X size={18}/></button></div>}
  </>;
}

export function StoreFooter({ initial }: { initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  const { config, branches } = useStorefront(initial);
  const social = [
    ['Facebook', safeHttps(config.contact?.facebookUrl)], ['Instagram', safeHttps(config.contact?.instagramUrl)],
    ['TikTok', safeHttps(config.contact?.tiktokUrl)], ['YouTube', safeHttps(config.contact?.youtubeUrl)],
  ].filter((item): item is [string, string] => !!item[1]);
  const brandName = config.brand?.name || 'BIGGEST';
  const footerLinks = config.navigation?.footerLinks || [
    { label: 'كل المنتجات', href: '/shop', group: 'shop' as const },
    { label: 'وصل حديثًا', href: '/new-arrivals', group: 'shop' as const },
    { label: 'المجموعات', href: '/collections', group: 'shop' as const },
    { label: 'دليل المقاسات', href: '/size-guide', group: 'shop' as const },
    { label: 'من نحن', href: '/about', group: 'brand' as const },
    { label: 'تواصل معنا', href: '/contact', group: 'service' as const },
    { label: 'الشحن والاستبدال', href: '/shipping-returns', group: 'service' as const },
    { label: 'متابعة الطلب', href: '/account', group: 'service' as const },
  ];
  const groups = [
    { key: 'shop', title: 'تسوق BIGGEST' },
    { key: 'service', title: 'خدمة العملاء' },
    { key: 'brand', title: 'عن البراند' },
  ] as const;
  return <footer className="store-footer-pro" dir="rtl">
    <div className="store-footer-brand"><img src={safeImage(config.brand?.logoUrl, '/brand/logo-white.png')} alt={brandName}/><p>{config.brand?.tagline || 'ملابس رجالي بمقاسات كبيرة.'}</p><small>© {brandName} {new Date().getFullYear()} · جميع الحقوق محفوظة</small></div>
    {groups.map(group => <div key={group.key}><b>{group.title}</b>{footerLinks.filter(item => (item.group || 'shop') === group.key && item.href.startsWith('/') && !item.href.startsWith('//')).map(item => <Link key={`${item.href}-${item.label}`} href={item.href}>{item.label}</Link>)}</div>)}
    <div><b>فروعنا وقنواتنا</b>{branches.slice(0, 3).map(branch => <span key={branch.id}>{branch.name}{branch.address ? ` — ${branch.address}` : ''}</span>)}<Link href="/branches">كل الفروع وساعات العمل</Link>{config.contact?.phone && <a href={`tel:${config.contact.phone}`}>{config.contact.phone}</a>}{social.map(([label, href]) => <a key={label} href={href} target="_blank" rel="noopener noreferrer">{label}</a>)}{!branches.length && !social.length && <Link href="/contact">بيانات التواصل</Link>}</div>
  </footer>;
}

export function StoreShell({ children, initial }: { children: React.ReactNode; initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  return <div className="store-root" dir="rtl"><StoreHeader initial={initial}/>{children}<StoreFooter initial={initial}/></div>;
}
