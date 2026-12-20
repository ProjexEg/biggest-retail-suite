import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BRANCH_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-return-quota-'));
const { db } = await import('./db.js');
const { applyChanges } = await import('./sync.js');
const { createSale, createReturn } = await import('./sales.js');

/**
 * The quota on the shelf is what is left of the allocation, and a return used to add to it without a ceiling: a unit
 * sold past the allocation and then returned lifted the quota above what head office gave the branch, so the till
 * believed it could sell stock the office never released.
 */
const BRANCH = 'aaaaaaaa-0000-4000-8000-00000000000a';
const LOCATION = 'cccccccc-0000-4000-8000-00000000000c';
const VARIANT = 'dddddddd-0000-4000-8000-00000000000d';
const MODEL = 'eeeeeeee-0000-4000-8000-00000000000e';

function shelf() {
  return db.prepare('select on_hand,offline_quota,offline_quota_allocated from stock_balances where variant_id=? and location_id=?')
    .get(VARIANT, LOCATION) as any;
}

function reset(allocated: number, onHand: number) {
  for (const t of ['stock_balances', 'variants', 'products', 'meta', 'sales', 'sale_lines', 'sale_payments', 'returns', 'return_lines', 'cash_movements', 'outbox', 'shifts']) db.exec(`delete from ${t}`);
  db.prepare('insert into products(id,model_code,name,price_minor,active,updated_at) values(?,?,?,?,1,?)')
    .run(MODEL, 'M-1', 'هودي', 100000, new Date().toISOString());
  db.prepare('insert into variants(id,product_id,sku,size,color,active) values(?,?,?,?,?,1)').run(VARIANT, MODEL, 'SKU-1', 'L', 'أسود');
  db.prepare("insert into meta(key,value) values('branch_id',?)").run(BRANCH);
  db.prepare("insert into meta(key,value) values('branch_location_id',?)").run(LOCATION);
  db.prepare('insert into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota,offline_quota_allocated) values(?,?,?,0,?,?)')
    .run(VARIANT, LOCATION, onHand, allocated, allocated);
}

const sell = (quantity: number, invoiceNo: string) => createSale({
  invoiceNo,
  lines: [{ variantId: VARIANT, quantity, unitPriceMinor: 100000, discountMinor: 0 }],
  paidMinor: quantity * 100000,
});

const giveBack = (saleId: string, quantity: number, documentNo: string) => createReturn({
  saleId, documentNo, reason: 'مقاس غلط', lines: [{ variantId: VARIANT, quantity }],
});

test('a unit sold past the allocation does not lift the quota above it when returned', () => {
  reset(5, 50);
  const sale = sell(8, 'BG-1') as any;
  assert.equal(Number(shelf().offline_quota), 0, 'the quota stops at zero, it never goes negative');
  giveBack(sale.saleId, 8, 'RET-1');
  assert.equal(Number(shelf().offline_quota), 5, 'the quota comes back to the allocation, not above it');
  assert.equal(Number(shelf().on_hand), 50, 'the pieces are back on the shelf');
});

test('a return inside the allocation restores the quota by exactly what came back', () => {
  reset(5, 50);
  const sale = sell(3, 'BG-2') as any;
  assert.equal(Number(shelf().offline_quota), 2);
  giveBack(sale.saleId, 2, 'RET-2');
  assert.equal(Number(shelf().offline_quota), 4);
});

test('a lower allocation arriving from the cloud lowers the ceiling the till may restore to', () => {
  reset(5, 50);
  const sale = sell(4, 'BG-3') as any;
  // Head office cuts the allocation to 2 while the sale is still in flight.
  applyChanges([{
    entity: 'branch_offline_quotas', operation: 'INSERT', entity_id: VARIANT,
    payload: { variant_id: VARIANT, branch_id: BRANCH, allocated: 2, consumed: 0, valid_until: '2099-01-01T00:00:00Z' },
  }] as any, LOCATION);
  // The four units the till has not pushed yet come off the new allocation too, so the shelf is left with nothing to
  // sell until that sale is pushed - which is the honest answer while the office has not seen it.
  assert.equal(Number(shelf().offline_quota), 0, 'unsynced sales come off the new allocation');
  assert.equal(Number(shelf().offline_quota_allocated), 2, 'the ceiling is the allocation now in force');
  giveBack(sale.saleId, 4, 'RET-4');
  assert.equal(Number(shelf().offline_quota), 2, 'the return cannot restore past the allocation that is in force');
});

test('the ceiling is the allocation, not what was left after selling', () => {
  reset(5, 50);
  assert.equal(Number(shelf().offline_quota_allocated), 5);
  const sale = sell(5, 'BG-5') as any;
  assert.equal(Number(shelf().offline_quota), 0);
  assert.equal(Number(shelf().offline_quota_allocated), 5, 'selling does not change the allocation');
  giveBack(sale.saleId, 5, 'RET-5');
  assert.equal(Number(shelf().offline_quota), 5);
});
