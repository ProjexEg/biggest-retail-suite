import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BRANCH_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-quota-'));
const { db } = await import('./db.js');
const { applyChanges } = await import('./sync.js');

/**
 * A quota belongs to one branch, and the change feed is the whole company's. The till used to read its own branch
 * from meta.branch_id alone, which is empty on a till set up company-wide - so the guard was switched off exactly
 * when it mattered, and another branch's remaining quantity was written onto this shelf.
 */
const BRANCH_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const BRANCH_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const LOCATION = 'cccccccc-0000-4000-8000-00000000000c';
const VARIANT = 'dddddddd-0000-4000-8000-00000000000d';
const MODEL = 'eeeeeeee-0000-4000-8000-00000000000e';

function reset(branchId: string | null) {
  for (const t of ['stock_balances', 'variants', 'products', 'meta']) db.exec(`delete from ${t}`);
  db.prepare('insert into products(id,model_code,name,price_minor,active,updated_at) values(?,?,?,?,1,?)')
    .run(MODEL, 'M-1', 'هودي', 100000, new Date().toISOString());
  db.prepare('insert into variants(id,product_id,sku,size,color,active) values(?,?,?,?,?,1)').run(VARIANT, MODEL, 'SKU-1', 'L', 'أسود');
  if (branchId) db.prepare("insert into meta(key,value) values('branch_id',?)").run(branchId);
}

const quota = (branchId: string | undefined, allocated = 10) => [{
  entity: 'branch_offline_quotas', operation: 'INSERT', entity_id: VARIANT,
  payload: { variant_id: VARIANT, branch_id: branchId, allocated, consumed: 0, valid_until: '2099-01-01T00:00:00Z' },
}];
const shelf = () => db.prepare('select offline_quota from stock_balances where variant_id=? and location_id=?').get(VARIANT, LOCATION) as any;

test("another branch's quota never lands on this shelf", () => {
  reset(BRANCH_A);
  applyChanges(quota(BRANCH_B, 25) as any, LOCATION);
  assert.equal(shelf(), undefined);
});

test('this branch keeps its own quota', () => {
  reset(BRANCH_A);
  applyChanges(quota(BRANCH_A, 7) as any, LOCATION);
  assert.equal(Number(shelf().offline_quota), 7);
});

test('a till that cannot name its branch skips the quota instead of applying one', () => {
  reset(null);
  applyChanges(quota(BRANCH_A, 9) as any, LOCATION);
  assert.equal(shelf(), undefined);
});

test('a payload with no branch on it is skipped, not applied to whoever is reading', () => {
  reset(BRANCH_A);
  applyChanges(quota(undefined, 9) as any, LOCATION);
  assert.equal(shelf(), undefined);
});

test('a delete from another branch leaves this shelf alone', () => {
  reset(BRANCH_A);
  applyChanges(quota(BRANCH_A, 5) as any, LOCATION);
  assert.equal(Number(shelf().offline_quota), 5);
  applyChanges([{ entity: 'branch_offline_quotas', operation: 'DELETE', entity_id: VARIANT, payload: { variant_id: VARIANT, branch_id: BRANCH_B } }] as any, LOCATION);
  assert.equal(Number(shelf().offline_quota), 5);
});
