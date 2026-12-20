import test from 'node:test';
import assert from 'node:assert/strict';
import { exportCell } from './xlsx';

test('a code that only looks numeric stays text, so a SKU keeps its leading zeros', () => {
  assert.equal(exportCell('0012'), '0012');
  assert.equal(exportCell('0012-L'), '0012-L');
  assert.equal(exportCell('01234567890'), '01234567890'); // a phone number is not a quantity
  assert.equal(exportCell('12345678901234567'), '12345678901234567'); // more digits than a double can hold
});

test('real numbers and dates keep their type', () => {
  assert.equal(exportCell(12), 12);
  assert.equal(exportCell(-2.5), -2.5);
  assert.equal(exportCell('12'), 12);
  assert.equal(exportCell('1,234'), 1234);
  assert.equal(exportCell('0.5'), 0.5);
  const at = new Date('2026-12-18T10:00:00Z');
  assert.equal(exportCell(at), at);
  assert.ok(exportCell('2026-12-18T10:00:00Z') instanceof Date);
});

test('empty values and plain text survive as they are', () => {
  assert.equal(exportCell(null), '');
  assert.equal(exportCell(undefined), '');
  assert.equal(exportCell('فرع طنطا'), 'فرع طنطا');
});

test('a date cell is the instant that was stored, whatever timezone the browser is in', async () => {
  const { serialDate } = await import('./xlsx');
  // 18 Dec 2026 is serial 46374 (days since 1899-12-30). Read through the local getters the value moved by the
  // browser's offset, so a Cairo user exported the 18th and Excel showed the 17th.
  assert.equal(serialDate(new Date('2026-12-18T00:00:00Z')), 46374);
  assert.equal(serialDate(new Date('2026-12-18T12:00:00Z')), 46374.5);
});
