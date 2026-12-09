import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeImportUrl, toPriceMinor, cleanText, parseProductHtml, parseShopifyProduct, isBigTallSize, filterBigTallSizes, sniffImage } from './product-import.ts';

test('URL guard accepts public https and refuses SSRF shapes', () => {
  assert.equal(assertSafeImportUrl('https://shop.example-store.com/p/1').hostname, 'shop.example-store.com');
  for (const bad of ['http://a.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://user:pw@a.com/x', 'https://a.com:8443/x', 'https://intranet/x', 'https://a.internal/x', 'https://[::1]/x', 'ftp://a.com', 'nope', 'https://10.0.0.1/']) {
    assert.throws(() => assertSafeImportUrl(bad), Error, bad);
  }
});
test('price parsing handles separators, Arabic digits and junk', () => {
  assert.equal(toPriceMinor('1,250.50'), 125050);
  assert.equal(toPriceMinor('1.250,50'), 125050);
  assert.equal(toPriceMinor('EGP 980'), 98000);
  assert.equal(toPriceMinor('٩٨٠'), 98000);
  assert.equal(toPriceMinor('-5'), null);
  assert.equal(toPriceMinor('abc'), null);
  assert.equal(toPriceMinor(undefined), null);
});
test('cleanText strips tags, scripts and decodes entities', () => {
  assert.equal(cleanText('<p>قميص &amp; بنطلون</p><script>alert(1)</script>'), 'قميص & بنطلون');
  assert.equal(cleanText('a&#39;b&#x41;'), "a'bA");
});
const ld = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"قميص أكسفورد","description":"<b>خامة</b> قطن","sku":"OX-1","brand":{"@type":"Brand","name":"Acme"},
"image":["/img/a.jpg","http://insecure/x.jpg","https://cdn.example.org/b.jpg"],"offers":[{"@type":"Offer","price":"780.00","priceCurrency":"EGP"},{"@type":"Offer","price":"820","priceCurrency":"EGP"}]}]}</script></head></html>`;
test('JSON-LD product is parsed; insecure images dropped; lowest price used', () => {
  const p = parseProductHtml(ld, 'https://shop.example.org/p/ox')!;
  assert.equal(p.extractedFrom, 'json-ld');
  assert.equal(p.title, 'قميص أكسفورد');
  assert.equal(p.description, 'خامة قطن');
  assert.equal(p.priceMinor, 78000);
  assert.equal(p.currency, 'EGP');
  assert.deepEqual(p.images, ['https://shop.example.org/img/a.jpg', 'https://cdn.example.org/b.jpg']);
});
test('broken JSON-LD falls back to OpenGraph', () => {
  const html = `<script type="application/ld+json">{broken</script><meta property="og:title" content="Polo"><meta property="og:image" content="https://x.example.org/p.png"><meta property="product:price:amount" content="620"><meta property="product:price:currency" content="EGP">`;
  const p = parseProductHtml(html, 'https://x.example.org/p')!;
  assert.equal(p.extractedFrom, 'open-graph');
  assert.equal(p.priceMinor, 62000);
  assert.deepEqual(p.images, ['https://x.example.org/p.png']);
});
test('page without product data returns null', () => assert.equal(parseProductHtml('<html></html>', 'https://x.example.org/'), null));
test('Shopify JSON maps size/colour options', () => {
  const p = parseShopifyProduct({ product: { title: 'Tee', body_html: '<p>Soft</p>', vendor: 'V', options: [{ name: 'Size' }, { name: 'Color' }],
    variants: [{ option1: '3XL', option2: 'Black', price: '450.00', sku: 'T-1' }, { option1: 'M', option2: 'Black', price: '450.00' }], images: [{ src: 'https://cdn.example.org/t.jpg' }] } }, 'https://s.example.org/products/tee')!;
  assert.deepEqual(p.sizes, ['3XL', 'M']);
  assert.deepEqual(p.colors, ['Black']);
  assert.equal(p.priceMinor, 45000);
});
test('big & tall size rules', () => {
  assert.equal(isBigTallSize('3XL'), true);
  assert.equal(isBigTallSize('M'), false);
  assert.equal(isBigTallSize('XL'), false);
  assert.equal(isBigTallSize('46'), true);
  assert.equal(isBigTallSize('32'), false);
  assert.deepEqual(filterBigTallSizes(['S', 'XXL', ' 4 xl', '44', '30']), ['2XL', '4XL', '44']);
});
test('image magic bytes', () => {
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
});
