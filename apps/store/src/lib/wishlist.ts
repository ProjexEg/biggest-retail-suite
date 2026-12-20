import type { Product } from './catalog';

/**
 * What the wishlist page can draw.
 *
 * The saved list is a set of ids in the browser, and ids alone are not drawable: the page has to ask the catalogue for
 * the products, and the catalogue answers one page - sixty at most. A customer who saved a piece from page five saw
 * «لم تحفظ أي قطعة بعد» while the header counted three, because none of the three was on the page the catalogue
 * happened to answer with. The snapshot taken at the moment of saving closes that gap: a saved piece is drawn from what
 * the browser kept, and the catalogue page only fills in ids saved before snapshots existed.
 */
export function snapshotOf(product: Product): Product {
  // A copy, so a later render cannot mutate the saved one through the object the grid is holding.
  return { ...product, images: [...(product.images || [])], variants: (product.variants || []).map(variant => ({ ...variant })) };
}

/**
 * The saved pieces in the order they were saved, each from the freshest source available: the catalogue page when the
 * piece is on it (price and availability as they are now), otherwise the snapshot the browser kept.
 *
 * `missing` counts the ids nothing could be found for - saved on another device's copy of the shop, or saved before
 * snapshots existed and no longer on the answered page. The page says so instead of pretending the list is empty.
 */
export function mergeWishlist(wishlist: string[], snapshots: Product[], page: Product[]): { products: Product[]; missing: number } {
  const byId = new Map<string, Product>();
  for (const product of page) byId.set(product.id, product);
  for (const product of snapshots) if (!byId.has(product.id)) byId.set(product.id, product);
  const products = wishlist.map(id => byId.get(id)).filter((product): product is Product => Boolean(product));
  return { products, missing: wishlist.length - products.length };
}
