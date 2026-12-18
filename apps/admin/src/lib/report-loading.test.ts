import test from 'node:test';
import assert from 'node:assert/strict';
import { isProductSalesResult } from './report-loading';

const ok = { range: { from: '2026-11-18', to: '2026-12-18', branch: null }, totals: { qty: 1 }, columns: [], rows: [] };

test('a product sales answer needs totals, columns and rows', () => {
  assert.equal(isProductSalesResult(ok), true);
  assert.equal(isProductSalesResult({ ...ok, rows: undefined }), false);
  assert.equal(isProductSalesResult({ ...ok, columns: {} }), false);
  assert.equal(isProductSalesResult({ ...ok, totals: null }), false);
  assert.equal(isProductSalesResult([]), false);
  assert.equal(isProductSalesResult(null), false);
});
