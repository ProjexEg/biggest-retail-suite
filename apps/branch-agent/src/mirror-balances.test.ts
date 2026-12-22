import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.BRANCH_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'mirror-balances-'));

const { store } = await import('./mirror.js');
const { db } = await import('./db.js');

test('a mirrored balance is a balance the shelf can read', () => {
  const variant = '11111111-1111-4111-8111-111111111111';
  const location = '22222222-2222-4222-8222-222222222222';
  store('balances', [{ variant_id: variant, location_id: location, on_hand: 10, reserved: 1, available_quantity: 9 }]);
  const row = db.prepare('select on_hand, reserved from stock_balances where variant_id=? and location_id=?').get(variant, location) as any;
  assert.equal(Number(row?.on_hand), 10, 'the shelf sees the cloud count');
  assert.equal(Number(row?.reserved), 1, 'and what is held');
});

test('a later refresh corrects the count instead of doubling the row', () => {
  const variant = '11111111-1111-4111-8111-111111111111';
  const location = '22222222-2222-4222-8222-222222222222';
  store('balances', [{ variant_id: variant, location_id: location, on_hand: 4, reserved: 0, available_quantity: 4 }]);
  const rows = db.prepare('select on_hand from stock_balances where variant_id=? and location_id=?').all(variant, location) as any[];
  assert.equal(rows.length, 1, 'one row per variant and place');
  assert.equal(Number(rows[0].on_hand), 4, 'with the newest count');
});
