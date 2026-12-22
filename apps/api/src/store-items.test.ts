import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storeItemLine, sellableOnline } from './store-items';

const image = (_base: string, key: string) => `https://media/${key}`;
const model = {
  id: 'model-1', code: 'M-0059', name: 'بولو قطن', slug: 'polo', base_price_minor: 70000,
  model_images: [{ storage_key: 'b.webp', sort_order: 2 }, { storage_key: 'a.webp', sort_order: 1 }],
  variants: [
    { id: 'v-3xl', size: '3XL', color_name: 'رمادي', color_code: '01', sku: '0059-01-3XL', active: true, price_minor: 70000 },
    { id: 'v-4xl', size: '4XL', color_name: 'رمادي', color_code: '01', sku: '0059-01-4XL', active: true, price_minor: 80000 },
  ],
};

test('a bag line is priced at its own size, not the product minimum', () => {
  const stock = new Map([['v-4xl', 5]]);
  const line = storeItemLine(model, model.variants[1], stock, { safety_stock: 1 }, '', image);
  assert.equal(line.variantId, 'v-4xl');
  assert.equal(line.priceMinor, 80000);            // the 4XL price, though the product starts at 70000
  assert.equal(line.product.priceMinor, 70000);    // the product's own "from" price stays the catalogue's
  assert.deepEqual(line.product.variants.map(v => v.id), ['v-4xl']);
});

test('availability is stock minus the office safety stock, never below zero', () => {
  assert.equal(sellableOnline(5, 1), 4);
  assert.equal(sellableOnline(0, 3), 0);
  assert.equal(sellableOnline(3, 0), 3);
  const line = storeItemLine(model, model.variants[0], new Map([['v-3xl', 2]]), { safety_stock: 2 }, '', image);
  assert.equal(line.available, 0);
  assert.equal(line.product.variants[0].available, 0);
});

test('the images are the product images in the catalogue order', () => {
  const line = storeItemLine(model, model.variants[0], new Map(), {}, '', image);
  assert.deepEqual(line.product.images, ['https://media/a.webp', 'https://media/b.webp']);
});

test('the numbers a line carries are the numbers the catalogue prints', () => {
  // The catalogue shows a variant's priceMinor from the variant row and its available from stock minus safety; a bag
  // line that used anything else would show one total in the summary and charge another.
  const stock = new Map([['v-3xl', 10]]);
  const line = storeItemLine(model, model.variants[0], stock, { safety_stock: 3 }, '', image);
  assert.equal(line.priceMinor, 70000);
  assert.equal(line.available, 7);
  assert.equal(line.product.variants[0].priceMinor, 70000);
  assert.equal(line.product.variants[0].size, '3XL');
  assert.equal(line.product.code, 'M-0059');
});
