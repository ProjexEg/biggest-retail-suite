import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Guards for the 21 Dec returns screen: ten of twenty-four returns were written against a different invoice than the one
 * chosen, because the save sent the id in the form and nothing compared it with the number on the screen. These are the
 * four changes that make that impossible to undo quietly.
 */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const save = source('./return-save.ts');
const dashboard = source('../components/dashboard.tsx');
const panels = source('../components/dashboard-panels.tsx');

test('one door writes a return, and it reads the sale before it writes', () => {
  assert.match(save, /from\('sales'\)[\s\S]*?\.eq\('id', input\.saleId\)/, 'the sale is read back by id first');
  assert.match(save, /confirmed !== sale\.invoice_no[\s\S]*?INVOICE_CHANGED/, 'the number on the screen is compared with the row');
  const rpcAt = save.indexOf("rpc('post_sale_return'");
  const compareAt = save.indexOf('INVOICE_CHANGED');
  assert.ok(compareAt > 0 && rpcAt > compareAt, 'the comparison happens before the function is called');
});

test('nothing else calls post_sale_return directly', () => {
  assert.equal(dashboard.includes("rpc('post_sale_return'"), false, 'the console goes through saveReturn');
  assert.ok(dashboard.includes('saveReturn(db,'), 'the save button uses the door');
});

test('the message names the invoice and the money, from the rows that were written', () => {
  assert.match(save, /from\('return_lines'\)[\s\S]*?refund_minor/, 'the refund is read back from the written lines');
  assert.match(dashboard, /تم تسجيل مرتجع على الفاتورة \$\{written\.invoiceNo\}/, 'the success message carries the invoice number');
});

test('the screen reads the picked invoice itself, so the paid share is the real one', () => {
  assert.match(panels, /from\('sales'\)\.select\('id,invoice_no,total_minor,paid_minor,occurred_at,customers\(name\)'\)[\s\S]*?\.eq\('id', form\.saleId\)/, 'the panel loads the sale row');
  assert.match(panels, /const sale = \(saleRow && saleRow\.id === form\.saleId/, 'the row it loaded is the one used');
  assert.match(panels, /Number\(sale\.paid_minor\) \/ grossMinor/, 'the paid share comes from the sale, not from a default of 1');
});

test('the suggestion list does not move under a press', () => {
  assert.match(panels, /pinnedRef\.current = Date\.now\(\)/, 'a press pins the list');
  assert.match(panels, /Date\.now\(\) - pinnedRef\.current > 400/, 'and it is not replaced while the click is in flight');
  assert.match(panels, /startsWith\(lower\)/, 'the nearest match is listed first, not merely the newest');
});

test('the quantity column says it is the one to fill, and the box is not mistaken for the remaining', () => {
  assert.match(panels, /الكمية المرتجعة \(اكتبها\)/, 'the column header says the quantity is typed');
  assert.match(panels, /الرقم اللي في عمود «متبقٍ» هو المتاح للإرجاع، مش الكمية المطلوبة/, 'the hint names the column the person must fill');
  assert.match(panels, /autoFocus=\{lines\.length === 1\}/, 'a single-line invoice puts the cursor in the quantity box');
  assert.match(panels, /جارٍ تحميل أصناف الفاتورة…/, 'a disabled «الكل» says why while the rows load');
});
