'use client';

import { createContext, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import type { CartLine, Product, Variant } from '@/lib/catalog';

type StoreContextValue = {
  cart: CartLine[];
  wishlist: string[];
  hydrated: boolean;
  addToCart: (product: Product, variant: Variant, quantity?: number) => { ok: boolean; message?: string };
  removeFromCart: (variantId: string) => void;
  setQuantity: (variantId: string, quantity: number) => void;
  toggleWishlist: (productId: string) => void;
  clearCart: () => void;
  cartCount: number;
  cartTotal: number;
};
const StoreContext = createContext<StoreContextValue | null>(null);
const CART_KEY = 'biggest-store-cart-v3';
const WISHLIST_KEY = 'biggest-store-wishlist-v3';

export function StoreProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const savedCart = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      const savedWishlist = JSON.parse(localStorage.getItem(WISHLIST_KEY) || '[]');
      if (Array.isArray(savedCart)) setCart(savedCart.filter(x => x?.product?.id && x?.variant?.id && Number(x.quantity) > 0));
      if (Array.isArray(savedWishlist)) setWishlist(savedWishlist.filter(x => typeof x === 'string'));
    } catch {
      localStorage.removeItem(CART_KEY);
      localStorage.removeItem(WISHLIST_KEY);
    }
    setHydrated(true);
  }, []);

  useEffect(() => { if (hydrated) localStorage.setItem(CART_KEY, JSON.stringify(cart)); }, [cart, hydrated]);
  useEffect(() => { if (hydrated) localStorage.setItem(WISHLIST_KEY, JSON.stringify(wishlist)); }, [wishlist, hydrated]);

  const value = useMemo<StoreContextValue>(() => {
    const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
    const cartTotal = cart.reduce((sum, line) => sum + (line.variant.priceMinor ?? line.product.priceMinor) * line.quantity, 0);
    return {
      cart, wishlist, hydrated, cartCount, cartTotal,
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
        setCart(previous => previous.map(line => {
          if (line.variant.id !== variantId) return line;
          const safe = Math.max(1, Math.floor(quantity || 1));
          if (line.variant.available !== undefined && safe > line.variant.available) return line;
          return { ...line, quantity: safe };
        }));
      },
      toggleWishlist(productId) { setWishlist(previous => previous.includes(productId) ? previous.filter(id => id !== productId) : [...previous, productId]); },
      clearCart() { setCart([]); },
    };
  }, [cart, wishlist, hydrated]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore must be used within StoreProvider');
  return value;
}
