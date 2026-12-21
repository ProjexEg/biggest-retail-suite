// What reaches the store when a product's pictures are missing or unreachable.
//
// The list used to drop any product with no image, so a piece the shop sells simply was not in the store and its page
// answered 404 — a sale the shop never hears about. It now carries a placeholder, and the placeholder is kept out of
// the one place a picture is chosen as a cover: the home page's category cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProducts, normalizeCategories, homeCatalogSlice } from './catalog.js';

const variant = { id: 'v1', sku: 'BG-1-M', size: 'M', color: 'أسود', available: 3 };

test('a product with no image still reaches the store, with the placeholder', () => {
  const [product] = normalizeProducts([{ id: 'p1', name: 'قميص', slug: 'qamis', images: [], variants: [variant] }]);
  assert.ok(product, 'the product is not dropped');
  assert.deepEqual(product.images, ['/placeholder-product.svg']);
});

test('an image that is not https is not used, and the product still shows', () => {
  const [product] = normalizeProducts([{ id: 'p1', name: 'قميص', slug: 'qamis', images: ['http://insecure/x.jpg', 'javascript:alert(1)'], variants: [variant] }]);
  assert.deepEqual(product.images, ['/placeholder-product.svg']);
});

test('a real https image is kept as it is', () => {
  const [product] = normalizeProducts([{ id: 'p1', name: 'قميص', slug: 'qamis', images: ['https://cdn.example/x.jpg'], variants: [variant] }]);
  assert.deepEqual(product.images, ['https://cdn.example/x.jpg']);
});

test('the placeholder never becomes a category cover', () => {
  // Four products fill the first four slots; the only product in the "shoes" category has no picture at all. The cover
  // pass used to add the first product of every uncovered category, so the category card showed «لا توجد صورة للمنتج».
  const rows = [
    { id: 'p1', name: 'أ', slug: 'a', categorySlug: 'shirts', images: ['https://cdn.example/a.jpg'], variants: [variant] },
    { id: 'p2', name: 'ب', slug: 'b', categorySlug: 'shirts', images: ['https://cdn.example/b.jpg'], variants: [variant] },
    { id: 'p3', name: 'ج', slug: 'c', categorySlug: 'shirts', images: ['https://cdn.example/c.jpg'], variants: [variant] },
    { id: 'p4', name: 'د', slug: 'd', categorySlug: 'shirts', images: ['https://cdn.example/d.jpg'], variants: [variant] },
    { id: 'p5', name: 'بلا صورة', slug: 'no-image', categorySlug: 'shoes', images: [], variants: [variant] },
  ];
  const products = normalizeProducts(rows);
  const slice = homeCatalogSlice(products);
  assert.ok(!slice.some((product) => product.id === 'p5'), 'the photo-less product is not pulled in as the shoes cover');
  assert.ok(slice.every((product) => product.images[0] !== '/placeholder-product.svg'));
});

test('a category cover that points at the retired demo media is treated as no cover', () => {
  // Four categories still carry a cover under /demo-media/, a path the bucket no longer serves: the collections page
  // drew a broken image instead of falling back to a photo of a piece in that category.
  const [demo, live, http] = normalizeCategories([
    { slug: 'tshirts', name: 'تيشيرتات', imageUrl: 'https://cdn.example/demo-media/m0001-1.svg' },
    { slug: 'jackets', name: 'جاكيتات', imageUrl: 'https://cdn.example/products/real.jpg' },
    { slug: 'polo', name: 'بولو', imageUrl: 'http://cdn.example/products/old.jpg' },
  ]);
  assert.equal(demo.imageUrl, '');
  assert.equal(live.imageUrl, 'https://cdn.example/products/real.jpg');
  assert.equal(http.imageUrl, '');
});
