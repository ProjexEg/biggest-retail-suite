import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceHtml, invoiceReceiptHtml, type Invoice } from './invoice-document';

/**
 * One sale, three ways to be discounted: by the shop's own offer, by the cashier at the counter, by both. The paper has
 * to show ONE discount figure in all three cases, and the three rows have to add up: before - discount = total.
 */
const line = (over: Partial<Invoice['lines'][number]> = {}) => ({
  name: 'هودي قطن', sku: '0011-02-L', size: 'L', color: 'أسود', quantity: 2, unitPriceMinor: 85000, discountMinor: 0, compareAtMinor: 100000, ...over,
});
const make = (over: Partial<Invoice> = {}): Invoice => ({
  invoiceNo: 'INV-2026-0001', at: '2026-12-18T00:30:00+02:00', branch: 'فرع الإسكندرية', customer: 'أحمد', paymentMethod: 'نقدي',
  subtotalMinor: 170000, discountMinor: 5000, totalMinor: 165000, paidMinor: 165000, lines: [line()], ...over,
});

/** The money the invoice prints, read back out of the HTML so the assertions are about the paper, not the object. */
const amounts = (html: string, label: string): string => {
  const row = new RegExp(`<span>${label}</span><span>(?:<span class="money" dir="rtl">)?([^<]+)`).exec(html);
  return row ? row[1].trim() : '';
};

test('both an offer and a cashier discount print as ONE discount row that adds up', () => {
  const html = invoiceHtml(make());
  assert.doesNotMatch(html, /خصم العروض/);
  assert.doesNotMatch(html, /قبل خصم العروض/);
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '2,000 ج.م');
  assert.equal(amounts(html, 'الخصم'), '350 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,650 ج.م');
  assert.match(html, /class="was"/); // the per-line before price stays: it is a price, not a discount row
});

test('an offer on its own is the same single discount row', () => {
  const html = invoiceHtml(make({ discountMinor: 0, totalMinor: 170000, paidMinor: 170000 }));
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '2,000 ج.م');
  assert.equal(amounts(html, 'الخصم'), '300 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,700 ج.م');
});

test('a cashier discount on its own is the same single discount row', () => {
  const html = invoiceHtml(make({ lines: [line({ compareAtMinor: null })], subtotalMinor: 170000, discountMinor: 5000, totalMinor: 165000, paidMinor: 165000 }));
  assert.doesNotMatch(html, /class="was"/);
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '1,700 ج.م');
  assert.equal(amounts(html, 'الخصم'), '50 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,650 ج.م');
});

test('a sale with no discount at all prints a zero discount row and a total equal to its lines', () => {
  const html = invoiceHtml(make({ lines: [line({ compareAtMinor: null, discountMinor: 0 })], subtotalMinor: 170000, discountMinor: 0, totalMinor: 170000, paidMinor: 170000 }));
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '1,700 ج.م');
  assert.equal(amounts(html, 'الخصم'), '0 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,700 ج.م');
});

test('the 80mm receipt carries the same one discount row', () => {
  const html = invoiceReceiptHtml(make());
  assert.doesNotMatch(html, /خصم العروض/);
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '2,000 ج.م');
  assert.equal(amounts(html, 'الخصم'), '350 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,650 ج.م');
  assert.match(html, /قبل الخصم[\s\S]*?1,000/);
});

test('the 80mm receipt prints a cashier discount on its own as the same single row', () => {
  // The roll is what the customer walks out with, so the three ways a sale is discounted have to land on it the same
  // way they land on the A4: one discount row, and a total that is the discount taken off the price before it.
  const html = invoiceReceiptHtml(make({ lines: [line({ compareAtMinor: null })], subtotalMinor: 170000, discountMinor: 5000, totalMinor: 165000, paidMinor: 165000 }));
  assert.doesNotMatch(html, /class="was"/);
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '1,700 ج.م');
  assert.equal(amounts(html, 'الخصم'), '50 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,650 ج.م');
});

test('a line whose before-price is not higher than the charged price never invents a discount', () => {
  const html = invoiceHtml(make({ lines: [line({ unitPriceMinor: 90000, compareAtMinor: 80000 })], subtotalMinor: 180000, discountMinor: 0, totalMinor: 180000, paidMinor: 180000 }));
  assert.doesNotMatch(html, /class="was"/);
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '1,800 ج.م');
  assert.equal(amounts(html, 'الخصم'), '0 ج.م');
});

test('a till sale whose header discount is still zero still prints its discount, read from the lines', () => {
  // What a sale rung at a branch looks like before the cloud has summed the lines into the header: the money is on the
  // lines, the header says 0. The paper must not print a sale with no discount.
  const html = invoiceHtml(make({ lines: [line({ discountMinor: 2500 })], subtotalMinor: 170000, discountMinor: 0, totalMinor: 165000, paidMinor: 165000 }));
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '2,000 ج.م');
  assert.equal(amounts(html, 'الخصم'), '350 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,650 ج.م');
});

/**
 * The branch block: the name always, the address and phone only when the branch has them. Both papers, because a
 * receipt reprinted on the roll has to say what the A4 says.
 */
test('a branch with an address and a phone prints all three, on the A4 and on the roll', () => {
  const inv = make({ branchAddress: '٢٧ شارع الجلاء، القاهرة', branchPhone: '0100 000 0000' });
  const a4 = invoiceHtml(inv);
  assert.match(a4, /فرع الإسكندرية/);
  assert.match(a4, /٢٧ شارع الجلاء، القاهرة/);
  assert.match(a4, /0100 000 0000/);
  const roll = invoiceReceiptHtml(inv);
  assert.match(roll, /فرع الإسكندرية/);
  assert.match(roll, /٢٧ شارع الجلاء، القاهرة/);
  assert.match(roll, /0100 000 0000/);
});

test('a branch with no address and no phone prints no line for them on either paper', () => {
  const inv = make({ branchAddress: null, branchPhone: null });
  const a4 = invoiceHtml(inv);
  assert.doesNotMatch(a4, /class="wrap"/);
  assert.doesNotMatch(a4, /class="phone"/);
  const roll = invoiceReceiptHtml(inv);
  assert.doesNotMatch(roll, /<div class="sub"><\/div>/);
  assert.doesNotMatch(roll, /<div class="sub" dir="ltr"><\/div>/);
});

test('a branch whose address was saved as blanks is treated as one with no address', () => {
  const inv = make({ branchAddress: '   ', branchPhone: '  ' });
  const a4 = invoiceHtml(inv);
  assert.doesNotMatch(a4, /class="wrap"/);
  assert.doesNotMatch(a4, /class="phone"/);
  assert.doesNotMatch(invoiceReceiptHtml(inv), /<div class="sub">\s*<\/div>/);
});

test('one of the two filled in prints that one and leaves the other off', () => {
  const a4 = invoiceHtml(make({ branchAddress: 'شارع الجلاء، القاهرة', branchPhone: null }));
  assert.match(a4, /class="wrap"/);
  assert.doesNotMatch(a4, /class="phone"/);
});

test('a sale that carries tax prints it as its own row, and the discount is measured without it', () => {
  // The goods cost 1,700 after the offer; 50 of tax sits on top of that, so the paper must read
  // before 2,000 - discount 300 + tax 50 = total 1,750. Measuring the discount against 1,750 swallowed the tax into it.
  const html = invoiceHtml(make({ taxMinor: 5000, totalMinor: 175000, paidMinor: 175000 }));
  assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '2,000 ج.م');
  assert.equal(amounts(html, 'الخصم'), '300 ج.م');
  assert.equal(amounts(html, 'الضريبة'), '50 ج.م');
  assert.equal(amounts(html, 'الإجمالي'), '1,750 ج.م');
});

test('tax larger than the discount never eats the discount, and the 80mm receipt shows the same rows', () => {
  const invoice = make({ lines: [line({ compareAtMinor: null })], subtotalMinor: 170000, discountMinor: 0, taxMinor: 17000, totalMinor: 187000, paidMinor: 187000 });
  for (const html of [invoiceHtml(invoice), invoiceReceiptHtml(invoice)]) {
    assert.equal(amounts(html, 'الإجمالي قبل الخصم'), '1,700 ج.م');
    assert.equal(amounts(html, 'الخصم'), '0 ج.م');
    assert.equal(amounts(html, 'الضريبة'), '170 ج.م');
    assert.equal(amounts(html, 'الإجمالي'), '1,870 ج.م');
  }
});

test('a sale with no tax prints no tax row at all', () => {
  assert.doesNotMatch(invoiceHtml(make()), /الضريبة/);
  assert.doesNotMatch(invoiceReceiptHtml(make()), /الضريبة/);
});

test('the paper names the cashier who rang the sale, and the office can turn that line off', () => {
  const invoice = make({ cashier: 'محمد سامي' });
  for (const html of [invoiceHtml(invoice), invoiceReceiptHtml(invoice)]) assert.match(html, /الكاشير: <b>محمد سامي<\/b>/);
  assert.doesNotMatch(invoiceHtml(invoice, 'BIGGEST', { showCashier: false }), /الكاشير/);
  assert.doesNotMatch(invoiceReceiptHtml(invoice, 'BIGGEST', { showCashier: false }), /الكاشير/);
});

test('a sale recorded before the cashier was stored prints no empty label', () => {
  assert.doesNotMatch(invoiceHtml(make()), /الكاشير/);
  assert.doesNotMatch(invoiceReceiptHtml(make()), /الكاشير/);
});
