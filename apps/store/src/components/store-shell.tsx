'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Facebook, Heart, Instagram, Menu, Music2, Search, ShoppingBag, X, UserRound, Youtube } from 'lucide-react';
import { useStore } from './store-provider';
import { formatPhoneDisplay } from '@/lib/catalog';
import { useStorefront } from '@/lib/use-storefront';
import { branchHoursRows } from './branch-card';

type NavLink = { label: string; href: string };

// every page of the store lives in the nav bar; the footer repeats them for convenience only
const defaultNav: NavLink[] = [
  { label: 'الرئيسية', href: '/' },
  { label: 'كل المنتجات', href: '/shop' },
  { label: 'المجموعات', href: '/collections' },
  { label: 'وصل حديثًا', href: '/new-arrivals' },
  { label: 'دليل المقاسات', href: '/size-guide' },
  { label: 'الفروع', href: '/branches' },
  { label: 'تواصل معنا', href: '/contact' },
  { label: 'عن البراند', href: '/about' },
  { label: 'خدمة العملاء', href: '/shipping-returns' },
  { label: 'متابعة الطلب', href: '/account' },
];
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
  const configured = (config.navigation?.links || []).filter(item => item && item.href && item.label && item.href.startsWith('/'));
  const links = configured.length >= 6 ? configured : defaultNav;
  const withDefaults = defaultNav.filter(base => !links.some(item => item.href === base.href));
  const navLinks = [...links, ...withDefaults];
  function search() { const value = query.trim(); if (value) window.location.href = `/search?q=${encodeURIComponent(value)}`; }
  return <>
    <div className="store-announcement"><span>{config.homepage?.announcement || 'ملابس رجالي بمقاسات كبيرة — BIG & TALL'}</span><i/><span>اعرف مقاسك قبل الطلب من دليل المقاسات</span></div>
    <header className="store-header" dir="rtl">
      <button className="store-mobile-toggle" onClick={() => setMenuOpen(v => !v)} aria-label="فتح القائمة" aria-expanded={menuOpen}>{menuOpen ? <X/> : <Menu/>}</button>
      <Link href="/" className="store-logo" aria-label={brandName}><img src={logoSource(config.brand?.logoUrl, '/brand/logo-black.png')} alt={brandName}/></Link>
      <nav className={`store-nav ${menuOpen ? 'is-open' : ''}`} aria-label="القائمة الرئيسية">
        {navLinks.map(item => <Link key={`${item.href}-${item.label}`} href={safeHref(item.href)} onClick={() => setMenuOpen(false)}>{item.label}</Link>)}
      </nav>
      <div className="store-tools">
        <button aria-label="بحث" onClick={() => setSearchOpen(v => !v)}><Search size={19}/></button>
        <Link aria-label="حسابي" href="/account"><UserRound size={19}/></Link>
        <Link aria-label={`المفضلة ${wishlist.length}`} href="/wishlist" className="store-count-link"><Heart size={19}/><small>{wishlist.length}</small></Link>
        <Link aria-label={`حقيبة التسوق ${cartCount}`} href="/cart" className="store-count-link"><ShoppingBag size={20}/><small>{cartCount}</small></Link>
      </div>
    </header>
    {searchOpen && <div className="store-search-bar" dir="rtl"><Search size={18}/><input autoFocus placeholder="ابحث باسم القطعة أو كود الموديل" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(); }}/><button onClick={search}>بحث</button><button aria-label="إغلاق البحث" onClick={() => setSearchOpen(false)}><X size={18}/></button></div>}
  </>;
}

export function StoreFooter({ initial }: { initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  const { config, branches } = useStorefront(initial);
  const brandName = config.brand?.name || 'BIGGEST';
  const contact = config.contact || {};
  const phone = contact.phone || '';
  const whatsapp = (contact.whatsapp || '').replace(/\D/g, '');
  const socials = [
    { key: 'facebook', label: 'فيسبوك', href: safeHttps(contact.facebookUrl), Icon: Facebook },
    { key: 'instagram', label: 'إنستجرام', href: safeHttps(contact.instagramUrl), Icon: Instagram },
    { key: 'tiktok', label: 'تيك توك', href: safeHttps(contact.tiktokUrl), Icon: Music2 },
    { key: 'youtube', label: 'يوتيوب', href: safeHttps(contact.youtubeUrl), Icon: Youtube },
  ].filter(item => item.href);
  const todayKey = DAY_KEYS[new Date().getDay()];
  const configuredFooter = (config.navigation?.footerLinks || []).filter(item => item && item.href && item.href.startsWith('/') && item.label);
  const footerLinks = configuredFooter.length ? configuredFooter : defaultNav.map(item => ({ ...item, group: 'shop' as const }));
  const groups = [
    { key: 'shop', title: 'تسوق' },
    { key: 'service', title: 'خدمة العملاء' },
    { key: 'brand', title: 'عن البراند' },
  ] as const;
  return <footer className="store-footer" dir="rtl">
    <div className="store-footer-top">
      <div className="store-footer-brand">
        <img src={logoSource((config.brand?.logoUrl || '').includes('logo-black') ? '/brand/logo-white.png' : config.brand?.logoUrl, '/brand/logo-white.png')} alt={brandName}/>
        <p>{config.brand?.tagline || 'ملابس رجالي بمقاسات كبيرة، بقصّات مريحة ومقاسات واضحة.'}</p>
        {socials.length > 0 && <div className="store-footer-social">{socials.map(({ key, label, href, Icon }) => <a key={key} href={href} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}><Icon size={18}/></a>)}</div>}
      </div>
      <div className="store-footer-links">
        {groups.map(group => {
          const items = footerLinks.filter(item => (item.group || 'shop') === group.key);
          if (!items.length) return null;
          return <div className="store-footer-col" key={group.key}><b>{group.title}</b>{items.map(item => <Link key={`${item.href}-${item.label}`} href={safeHref(item.href)}>{item.label}</Link>)}</div>;
        })}
      </div>
      <div className="store-footer-contact">
        <b>تواصل معنا</b>
        {phone && <a href={`tel:${phone}`} dir="ltr">{formatPhoneDisplay(phone)}</a>}
        {whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">واتساب خدمة العملاء</a>}
        {contact.email && <a href={`mailto:${contact.email}`}>{contact.email}</a>}
        <Link href="/contact" className="store-footer-contact-all">كل قنوات التواصل</Link>
      </div>
    </div>
    {branches.length > 0 && <div className="store-footer-branches">
      <b>فروعنا اليوم</b>
      {branches.slice(0, 4).map(branch => {
        const today = branchHoursRows(branch.opening_hours).find(([label]) => label === DAY_LABEL[todayKey]);
        return <Link key={branch.id} href="/branches" className="store-footer-branch"><span>{branch.name}</span><small dir="ltr">{today ? today[1] : '—'}</small></Link>;
      })}
      <Link href="/branches" className="store-footer-branch-all">كل الفروع وساعات العمل</Link>
    </div>}
    <div className="store-footer-bottom">
      <span>© {brandName} {new Date().getFullYear()} · جميع الحقوق محفوظة</span>
      <span className="store-footer-trust">الدفع عند الاستلام · شحن لكل المحافظات · استبدال واسترجاع خلال 14 يومًا</span>
    </div>
  </footer>;
}

// The two brand marks are shipped twice: the PNG the settings point at, and a WebP of the same picture. The header and
// footer ask for the WebP, which is a third of the bytes, and fall back to the PNG only if the file is not there.
function logoSource(url: string | undefined, fallback: string) {
  const chosen = safeImage(url, fallback);
  // The -2 suffix is the second cut of the same picture: a new name so a browser holding the old one for a week asks again.
  return chosen.replace(/^\/brand\/(logo-(?:black|white))\.png$/, '/brand/$1-2.webp');
}

export function StoreShell({ children, initial }: { children: React.ReactNode; initial?: { config: import('@/lib/storefront').StorefrontConfig; branches: import('@/lib/storefront').StoreBranch[] } }) {
  return <div className="store-root" dir="rtl">    <a className="skip-link" href="#store-main">تخطي إلى المحتوى</a>
<StoreHeader initial={initial}/><div id="store-main" tabIndex={-1}>{children}</div><StoreFooter initial={initial}/></div>;
}
