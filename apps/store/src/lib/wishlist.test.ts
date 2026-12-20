// What the wishlist page draws, and what it says when it cannot draw everything.
//
// The saved list is ids in the browser. The page used to draw `products.filter(p => wishlist.includes(p.id))` where
// `products` is one catalogue page - sixty pieces at most, page one. A customer who saved a piece from page five saw
// «لم تحفظ أي قطعة بعد» while the header counted three. The snapshot kept at save time is what the page draws now, and
// the catalogue page only fills in ids saved before snapshots existed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeWishlist, snapshotOf } from './wishlist.js';
import type { Product } from './catalog.js';

const product = (id: string, name = id): Product => ({
  id, slug: id, code: `C-${id}`, name, category: 'تيشيرتات', categorySlug: 'tshirts',
  priceMinor: 50_000, description: '', images: ['https://cdn.example/a.jpg'],
  variants: [{ id: `${id}-v1`, sku: `${id}-M`, size: 'M', color: 'أسود', available: 2 }],
});

test('a piece saved from a page the catalogue did not answer is still drawn', () => {
  const saved = snapshotOf(product('p5', 'قطعة من الصفحة الخامسة'));
  // The catalogue page carries other pieces only.
  const { products, missing } = mergeWishlist(['p5'], [saved], [product('p1'), product('p2')]);
  assert.equal(products.length, 1);
  assert.equal(products[0].name, 'قطعة من الصفحة الخامسة');
  assert.equal(missing, 0);
});

test('the catalogue copy wins when the piece is on the page, so the price is the current one', () => {
  const snapshot = snapshotOf({ ...product('p1'), priceMinor: 40_000 });
  const fresh = { ...product('p1'), priceMinor: 45_000 };
  const { products } = mergeWishlist(['p1'], [snapshot], [fresh]);
  assert.equal(products[0].priceMinor, 45_000);
});

test('the order is the order they were saved in', () => {
  const { products } = mergeWishlist(['b', 'a'], [snapshotOf(product('a')), snapshotOf(product('b'))], []);
  assert.deepEqual(products.map(item => item.id), ['b', 'a']);
});

test('an id nothing can be found for is counted, not silently dropped', () => {
  const { products, missing } = mergeWishlist(['known', 'lost'], [snapshotOf(product('known'))], []);
  assert.equal(products.length, 1);
  assert.equal(missing, 1);
});

test('the snapshot is a copy, so a later render cannot change what was saved', () => {
  const original = product('p9');
  const saved = snapshotOf(original);
  saved.images.push('https://cdn.example/b.jpg');
  saved.variants[0].available = 99;
  assert.deepEqual(original.images, ['https://cdn.example/a.jpg']);
  assert.equal(original.variants[0].available, 2);
});
