'use client';

import { createContext, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import type { CartLine, Product, Variant } from '@/lib/catalog';
import { snapshotOf } from '@/lib/wishlist';

type StoreContextValue = {
  cart: CartLine[];
  wishlist: string[];
  // The saved pieces themselves, so the wishlist page can draw them without the catalogue page they came from.
  savedProducts: Product[];
  hydrated: boolean;
  addToCart: (product: Product, variant: Variant, quantity?: number) => { ok: boolean; message?: string };
  removeFromCart: (variantId: string) => void;
  setQuantity: (variantId: string, quantity: number) => { ok: boolean; message?: string };
  toggleWishlist: (product: Product | string) => void;
  // A saved piece the page could not draw is asked for by id, and what comes back is kept as a snapshot.
  rememberProducts: (products: Product[]) => void;
  // An id the shop says it does not have any more leaves the list, so the header count and the page agree.
  forgetWishlist: (ids: string[]) => void;
  clearCart: () => void;
  cartCount: number;
  cartTotal: number;
};
const StoreContext = createContext<StoreContextValue | null>(null);
const CART_KEY = 'biggest-store-cart-v3';
const WISHLIST_KEY = 'biggest-store-wishlist-v3';
// The pieces behind the ids. The ids stay the source of truth for the heart and the header count; this is what the
// wishlist page draws, because the catalogue only ever answers one page of the shop.
const WISHLIST_ITEMS_KEY = 'biggest-store-wishlist-items-v3';
const CART_COOKIE = 'biggest_cart_v3';

export function StoreProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [savedProducts, setSavedProducts] = useState<Product[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    // Anything in here can throw - a browser with storage blocked throws on the read itself, and the cleanup threw
    // again on the write, which left the whole app stuck on «جارٍ التحميل…» forever. Nothing in the first paint
    // depends on this finishing, so it finishes in a finally, whatever happens.
    try {
      const savedCart = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      const savedWishlist = JSON.parse(localStorage.getItem(WISHLIST_KEY) || '[]');
      const savedItems = JSON.parse(localStorage.getItem(WISHLIST_ITEMS_KEY) || '[]');
      if (Array.isArray(savedCart)) setCart(savedCart.filter(x => x?.product?.id && x?.variant?.id && Number(x.quantity) > 0));
      if (Array.isArray(savedWishlist)) setWishlist(savedWishlist.filter(x => typeof x === 'string'));
      if (Array.isArray(savedItems)) setSavedProducts(savedItems.filter(x => x?.id && x?.slug && x?.name));
    } catch {
      try { localStorage.removeItem(CART_KEY); localStorage.removeItem(WISHLIST_KEY); localStorage.removeItem(WISHLIST_ITEMS_KEY); } catch { /* storage is closed to us */ }
    } finally {
      setHydrated(true);
    }
  }, []);

  // The server cannot see localStorage, so the bag is mirrored into a small cookie that the checkout
  // page reads to render the summary in the first paint instead of growing it after hydration.
  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    try {
      const compact = cart.map(line => ({
        product: { id: line.product.id, slug: line.product.slug, code: line.product.code, name: line.product.name, priceMinor: line.product.priceMinor, images: [line.product.images?.[0] || ''] },
        variant: { id: line.variant.id, size: line.variant.size, color: line.variant.color, priceMinor: line.variant.priceMinor },
        quantity: line.quantity,
      }));
      document.cookie = `${CART_COOKIE}=${encodeURIComponent(JSON.stringify(compact))}; path=/; max-age=2592000; samesite=lax`;
    } catch { /* a blocked cookie only costs the first-paint summary */ }
  }, [cart, hydrated]);
  useEffect(() => { if (hydrated) localStorage.setItem(WISHLIST_KEY, JSON.stringify(wishlist)); }, [wishlist, hydrated]);
  useEffect(() => { if (hydrated) localStorage.setItem(WISHLIST_ITEMS_KEY, JSON.stringify(savedProducts)); }, [savedProducts, hydrated]);

  const value = useMemo<StoreContextValue>(() => {
    const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
    const cartTotal = cart.reduce((sum, line) => sum + (line.variant.priceMinor ?? line.product.priceMinor) * line.quantity, 0);
    return {
      cart, wishlist, savedProducts, hydrated, cartCount, cartTotal,
      addToCart(product, variant, quantity = 1) {
        if (!variant) return { ok: false, message: 'اختر اللون والمقاس أولًا.' };
        const existing = cart.find(line => line.variant.id === variant.id);
        const nextQuantity = (existing?.quantity || 0) + quantity;
        if (variant.available !== undefined && nextQuantity > variant.available) return { ok: false, message: 'الكمية المطلوبة أكبر من المتاح لهذا المقاس.' };
        setCart(previous => existing
          ? previous.map(line => line.variant.id === variant.id ? { ...line, quantity: nextQuantity } : line)
          : [...previous, { product, variant, quantity }]);
        return { ok: true };
      },
      removeFromCart(variantId) { setCart(previous => previous.filter(line => line.variant.id !== variantId)); },
      setQuantity(variantId, quantity) {
        const line = cart.find(item => item.variant.id === variantId);
        if (!line) return { ok: false, message: 'القطعة لم تعد في الحقيبة.' };
        const safe = Math.max(1, Math.floor(quantity || 1));
        // The stock on the line is what the shop last said. Asking for more than that used to do nothing at all, which
        // reads as a broken button; it says how many are there instead.
        if (line.variant.available !== undefined && safe > line.variant.available) {
          return { ok: false, message: `المتاح من مقاس ${line.variant.size} هو ${line.variant.available} قطعة.` };
        }
        setCart(previous => previous.map(item => item.variant.id === variantId ? { ...item, quantity: safe } : item));
        return { ok: true };
      },
      toggleWishlist(target) {
        const id = typeof target === 'string' ? target : target.id;
        const adding = !wishlist.includes(id);
        setWishlist(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
        // The piece itself is kept on the way in, and dropped on the way out, so the page never has to guess.
        if (adding) { if (typeof target !== 'string') setSavedProducts(previous => previous.some(item => item.id === id) ? previous : [...previous, snapshotOf(target)]); }
        else setSavedProducts(previous => previous.filter(item => item.id !== id));
      },
      rememberProducts(products) {
        if (!Array.isArray(products) || !products.length) return;
        setSavedProducts(previous => {
          const known = new Set(previous.map(item => item.id));
          const added = products.filter(item => item && item.id && item.slug && !known.has(item.id)).map(snapshotOf);
          return added.length ? [...previous, ...added] : previous;
        });
      },
      forgetWishlist(ids) {
        if (!Array.isArray(ids) || !ids.length) return;
        const gone = new Set(ids);
        setWishlist(previous => previous.filter(id => !gone.has(id)));
        setSavedProducts(previous => previous.filter(item => !gone.has(item.id)));
      },
      clearCart() { setCart([]); },
    };
  }, [cart, wishlist, savedProducts, hydrated]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore must be used within StoreProvider');
  return value;
}
