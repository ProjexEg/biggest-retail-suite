'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Heart, Menu, Search, ShoppingBag, X, UserRound, ChevronDown } from 'lucide-react';
import { useStore } from './store-provider';
import { useStorefront } from '@/lib/use-storefront';
import { branchHoursRows } from './branch-card';

type NavLink = { label: string; href: string };

const primaryNav: NavLink[] = [
  { label: 'الرئيسية', href: '/' },
  { label: 'كل المنتجات', href: '/shop' },
  { label: 'المجموعات', href: '/collections' },
  { label: 'وصل حديثًا', href: '/new-arrivals' },
  { label: 'دليل المقاسات', href: '/size-guide' },
  { label: 'الفروع', href: '/branches' },
  { label: 'تواصل معنا', href: '/contact' },
];
// pages that used to be reachable only from the footer
const moreNav: NavLink[] = [
  { label: 'عن البراند', href: '/about' },
  { label: 'خدمة العملاء', href: '/shipping-returns' },
  { label: 'متابعة الطلب', href: '/account' },
];
const SECONDARY_HREFS = new Set(moreNav.map(link => link.href));
const safeHref = (href: string) => href.startsWith('/') && !href.startsWith('//') ? href : '#';
const safeHttps = (value?: string) => { try { const url = new URL(value || ''); return url.protocol === 'https:' ? url.toString() : ''; } catch { return ''; } };
const safeImage = (value?: string, fallback = '') => value && (safeHttps(value) || (value.startsWith('/') && !value.startsWith('//') ? value : '')) || fallback;
const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_LABEL: Record<string, string> = { sunday: 'الأحد', monday: 'الاثنين', tuesday: 'الثلاثاء', wednesday: 'الأربعاء', thursday: 'الخميس', friday: 'الجمعة', saturday: 'السبت' };

export function StoreHeader({ initial }: { initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  const { cartCount, wishlist } = useStore();
  const { config } = useStorefront(initial);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const brandName = config.brand?.name || 'BIGGEST';
  const configured = (config.navigation?.links || []).filter(item => item && item.href && item.label);
  const configuredPrimary = configured.filter(item => !SECONDARY_HREFS.has(item.href));
  const primary = configuredPrimary.length >= 4 ? configuredPrimary : primaryNav;
  const more = [
    ...moreNav,
    ...configured.filter(item => SECONDARY_HREFS.has(item.href) && !moreNav.some(base => base.href === item.href)),
  ];
  const allLinks = [...primary, ...more];
  function search() { const value = query.trim(); if (value) window.location.href = `/search?q=${encodeURIComponent(value)}`; }
  return <>
    <div className="store-announcement"><span>{config.homepage?.announcement || 'ملابس رجالي بمقاسات كبيرة — BIG & TALL'}</span><i/><span>اعرف مقاسك قبل الطلب من دليل المقاسات</span></div>
    <header className="store-header" dir="rtl">
      <button className="store-mobile-toggle" onClick={() => setMenuOpen(v => !v)} aria-label="فتح القائمة" aria-expanded={menuOpen}>{menuOpen ? <X/> : <Menu/>}</button>
      <Link href="/" className="store-logo"><img src={safeImage(config.brand?.logoUrl, '/brand/logo-black.png')} alt={brandName}/><span>{brandName}</span></Link>
      <nav className={`store-nav ${menuOpen ? 'is-open' : ''}`} aria-label="القائمة الرئيسية">
        {primary.map(item => <Link key={`${item.href}-${item.label}`} href={safeHref(item.href)} onClick={() => setMenuOpen(false)}>{item.label}</Link>)}
        <details className="store-more">
          <summary>المزيد <ChevronDown size={14}/></summary>
          <div className="store-more-panel">{more.map(item => <Link key={`${item.href}-${item.label}`} href={safeHref(item.href)} onClick={() => setMenuOpen(false)}>{item.label}</Link>)}</div>
        </details>
        <div className="store-nav-extra">{allLinks.map(item => <Link key={`m-${item.href}-${item.label}`} href={safeHref(item.href)} onClick={() => setMenuOpen(false)}>{item.label}</Link>)}</div>
      </nav>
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
    ['فيسبوك', safeHttps(config.contact?.facebookUrl)], ['إنستجرام', safeHttps(config.contact?.instagramUrl)],
    ['تيك توك', safeHttps(config.contact?.tiktokUrl)], ['يوتيوب', safeHttps(config.contact?.youtubeUrl)],
  ].filter((item): item is [string, string] => !!item[1]);
  const brandName = config.brand?.name || 'BIGGEST';
  const todayKey = DAY_KEYS[new Date().getDay()];
  const footerLinks = (config.navigation?.footerLinks || [
    { label: 'كل المنتجات', href: '/shop', group: 'shop' as const },
    { label: 'وصل حديثًا', href: '/new-arrivals', group: 'shop' as const },
    { label: 'المجموعات', href: '/collections', group: 'shop' as const },
    { label: 'دليل المقاسات', href: '/size-guide', group: 'shop' as const },
    { label: 'عن البراند', href: '/about', group: 'brand' as const },
    { label: 'تواصل معنا', href: '/contact', group: 'service' as const },
    { label: 'خدمة العملاء', href: '/shipping-returns', group: 'service' as const },
    { label: 'متابعة الطلب', href: '/account', group: 'service' as const },
  ]).filter(item => item.href && item.href.startsWith('/') && !item.href.startsWith('//'));
  const groups = [
    { key: 'shop', title: 'تسوق' },
    { key: 'service', title: 'خدمة العملاء' },
    { key: 'brand', title: 'عن البراند' },
  ] as const;
  const phone = config.contact?.phone || '';
  const whatsapp = (config.contact?.whatsapp || '').replace(/\D/g, '');
  return <footer className="store-footer-pro" dir="rtl">
    <div className="store-footer-brand"><img src={safeImage(config.brand?.logoUrl, '/brand/logo-white.png')} alt={brandName}/><p>{config.brand?.tagline || 'ملابس رجالي بمقاسات كبيرة.'}</p></div>
    {groups.map(group => {
      const links = footerLinks.filter(item => (item.group || 'shop') === group.key);
      return links.length ? <div className="store-footer-col" key={group.key}><b>{group.title}</b>{links.map(item => <Link key={`${item.href}-${item.label}`} href={item.href}>{item.label}</Link>)}</div> : null;
    })}
    <div className="store-footer-col store-footer-contact"><b>تواصل</b>{phone && <a href={`tel:${phone}`} dir="ltr">{phone}</a>}{whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">واتساب</a>}{config.contact?.email && <a href={`mailto:${config.contact.email}`}>{config.contact.email}</a>}{social.length > 0 && <div className="store-footer-social">{social.map(([label, href]) => <a key={label} href={href} target="_blank" rel="noopener noreferrer">{label}</a>)}</div>}</div>
    {branches.length > 0 && <div className="store-footer-branches">
      <b>فروعنا اليوم</b>
      <ul>{branches.slice(0, 4).map(branch => {
        const today = branchHoursRows(branch.opening_hours).find(([label]) => label === DAY_LABEL[todayKey]);
        return <li key={branch.id}><Link href="/branches">{branch.name}</Link><span dir="ltr">{today ? today[1] : '—'}</span></li>;
      })}</ul>
      <Link className="store-footer-branches-all" href="/branches">كل الفروع وساعات العمل</Link>
    </div>}
    <div className="store-footer-legal">© {brandName} {new Date().getFullYear()} · جميع الحقوق محفوظة</div>
  </footer>;
}

export function StoreShell({ children, initial }: { children: React.ReactNode; initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  return <div className="store-root" dir="rtl"><StoreHeader initial={initial}/>{children}<StoreFooter initial={initial}/></div>;
}
