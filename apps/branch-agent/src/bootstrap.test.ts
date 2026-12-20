import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BRANCH_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-bootstrap-'));
const { db } = await import('./db.js');
const { runBootstrap, readProgress, resetBootstrapProgress, getState } = await import('./bootstrap.js');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// The snapshot's own count type, so a new entity cannot leave this fixture silently behind again (it did: the
// local copy of this type still listed four entities after the snapshot grew to six).
import type { Counts } from './bootstrap.js';

function wipe() {
  for (const t of ['products', 'variants', 'customers', 'stock_balances', 'sync_state', 'meta']) db.exec(`delete from ${t}`);
}

/** In-memory fake of the cloud API: same keyset-paging contract as apps/api. */
function fakeServer(counts: Partial<Counts>, opts: { failAtPage?: number; mismatch?: boolean; stall?: boolean; noSettings?: boolean } = {}) {
  const calls = { start: 0, pages: 0, complete: 0 };
  // The snapshot carries six entities now: the office's settings and cashboxes joined the four the till used to
  // download, so a fixture that knows only four throws instead of exercising what the code does with the other two.
  const all: Counts = { models: 0, variants: 0, customers: 0, quotas: 0, settings: 0, cashboxes: 0, setting_definitions: 0, settings_versions: 0, ...counts };
  const rows = {
    models: Array.from({ length: all.models }, (_, i) => ({ id: id(i + 1), code: `M${i}`, name: `Model ${i}`, base_price_minor: 1000 + i, active: true, created_at: '2026-01-01T00:00:00Z' })),
    variants: Array.from({ length: all.variants }, (_, i) => ({ id: id(i + 1), model_id: id((i % all.models) + 1), sku: `SKU-${i}`, size: 'XL', color_name: 'Black', barcode: `BC${i}`, active: true })),
    customers: Array.from({ length: all.customers }, (_, i) => ({ id: id(i + 1), name: `C${i}`, phone_normalized: `+2010${String(i).padStart(8, '0')}`, phone_last4: String(i % 10000).padStart(4, '0'), updated_at: '2026-01-01T00:00:00Z' })),
    quotas: Array.from({ length: all.quotas }, (_, i) => ({ variantId: id(i + 1), quantity: 5, validUntil: '2027-01-01T00:00:00Z', version: 1 })),
    settings: Array.from({ length: all.settings }, (_, i) => ({ key: `setting.${i}`, value: String(i), version: 1, value_type: 'number', default_value: '0', updated_at: '2026-01-01T00:00:00Z' })),
    cashboxes: Array.from({ length: all.cashboxes }, (_, i) => ({ id: id(i + 1), name: `Box ${i}`, branch_id: 'b-1', active: true })),
    setting_definitions: Array.from({ length: all.setting_definitions }, (_, i) => ({ key: `setting.${i}`, value_type: 'number', min_value: null, max_value: null, default_value: '0' })),
    settings_versions: Array.from({ length: all.settings_versions }, (_, i) => ({ id: id(i + 1), key: `setting.${i}`, value: String(i), version: 1, created_at: '2026-01-01T00:00:00Z' })),
  } as const;
  const keyOf = (entity: string, r: any) => (entity === 'quotas' ? r.variantId : entity === 'settings' ? r.key : r.id);
  const request = async (p: string, init?: { method?: string; body?: any }) => {
    const url = new URL(p, 'https://x.test');
    if (url.pathname.endsWith('/start')) { calls.start++; return { snapshotCursor: 777, asOf: '2026-12-08T00:00:00Z', location: { id: 'loc-1' }, counts: all }; }
    if (url.pathname.endsWith('/page')) {
      calls.pages++;
      if (opts.failAtPage && calls.pages === opts.failAtPage) throw Object.assign(new Error('network down'), { status: 0 });
      const entity = url.searchParams.get('entity') as keyof typeof rows; const after = url.searchParams.get('after') || ''; const limit = Number(url.searchParams.get('limit'));
      // A server older than the two new entities answers 400/404 for them, and the till is meant to carry on.
      if (opts.noSettings && (entity === 'settings' || entity === 'cashboxes')) throw Object.assign(new Error('unknown entity'), { status: 404 });
      const sorted = (rows[entity] as any[]).filter((r) => opts.stall || !after || keyOf(entity, r) > after);
      const slice = sorted.slice(0, limit); const more = sorted.length > limit;
      return { items: slice, nextAfter: opts.stall ? id(1) : more ? keyOf(entity, slice.at(-1)) : null, done: !more };
    }
    calls.complete++;
    if (opts.mismatch) throw Object.assign(new Error('mismatch'), { status: 409 });
    assert.equal(init?.method, 'POST');
    return { ok: true };
  };
  return { request, calls };
}

const count = (t: string) => (db.prepare(`select count(*) n from ${t}`).get() as any).n as number;

test('loads far past the old 2000/3000/10000/20000 caps, verified and complete', async () => {
  wipe();
  const sizes = { models: 2300, variants: 21000, customers: 3400, quotas: 10500, settings: 4, cashboxes: 2 };
  const server = fakeServer(sizes);
  await runBootstrap({ db, request: server.request, deviceId: 'dev-1', branchId: 'b-1', pageSize: 500 });
  assert.equal(count('products'), sizes.models);
  assert.equal(count('variants'), sizes.variants);
  assert.equal(count('customers'), sizes.customers);
  assert.equal(count('stock_balances'), sizes.quotas);
  assert.equal(getState(db, 'bootstrapped'), '1');
  assert.equal(getState(db, 'cursor'), '777');
  assert.equal(getState(db, 'bootstrap_session'), undefined);
  assert.equal(server.calls.start, 1);
  // readProgress reports every entity either server can serve, so the cloud-only names sit at zero on a LAN run.
  assert.deepEqual(readProgress(db).received, { ...sizes, setting_definitions: 0, settings_versions: 0 });
});

test('resumes after a network failure without restarting or duplicating rows', async () => {
  wipe();
  const sizes = { models: 1200, variants: 5000, customers: 900, quotas: 700, settings: 4, cashboxes: 2 };
  const first = fakeServer(sizes, { failAtPage: 6 });
  await assert.rejects(() => runBootstrap({ db, request: first.request, deviceId: 'dev-1', branchId: 'b-1', pageSize: 500 }), /network down/);
  assert.equal(getState(db, 'bootstrapped'), undefined, 'must not be marked ready after a failure');
  const partial = count('variants');
  assert.ok(partial > 0 && partial < sizes.variants);
  const second = fakeServer(sizes);
  await runBootstrap({ db, request: second.request, deviceId: 'dev-1', branchId: 'b-1', pageSize: 500 });
  assert.equal(second.calls.start, 0, 'the saved session is reused after a restart');
  assert.equal(count('variants'), sizes.variants);
  assert.equal(count('products'), sizes.models);
  assert.equal(getState(db, 'bootstrapped'), '1');
});

test('a server-side count mismatch discards progress and leaves the device not ready', async () => {
  wipe();
  const server = fakeServer({ models: 10, variants: 30, customers: 5, quotas: 4, settings: 2, cashboxes: 1 }, { mismatch: true });
  await assert.rejects(() => runBootstrap({ db, request: server.request, deviceId: 'd', branchId: 'b' }), /mismatch/);
  assert.equal(getState(db, 'bootstrapped'), undefined);
  assert.equal(getState(db, 'bootstrap_session'), undefined);
});

test('a server that never advances its cursor fails instead of looping forever', async () => {
  wipe(); resetBootstrapProgress(db);
  const server = fakeServer({ models: 50, variants: 1, customers: 1, quotas: 1, settings: 0, cashboxes: 0 }, { stall: true });
  await assert.rejects(() => runBootstrap({ db, request: server.request, deviceId: 'd', branchId: 'b', pageSize: 10 }), /BOOTSTRAP_CURSOR_STALLED/);
  assert.equal(getState(db, 'bootstrapped'), undefined);
});

test('quota pages subtract sales that are still unsynced so the branch cannot oversell', async () => {
  wipe();
  const server = fakeServer({ models: 1, variants: 1, customers: 1, quotas: 3, settings: 2, cashboxes: 1 });
  await runBootstrap({ db, request: server.request, deviceId: 'd', branchId: 'b', unsynced: () => new Map([[id(1), 2], [id(2), 99]]) });
  const q = (v: string) => (db.prepare('select offline_quota n from stock_balances where variant_id=?').get(v) as any).n;
  assert.equal(q(id(1)), 3);
  assert.equal(q(id(2)), 0);
  assert.equal(q(id(3)), 5);
});


test('a second bootstrap refreshes the quota without writing over the shelf', async () => {
  wipe(); resetBootstrapProgress(db);
  const sizes = { models: 1, variants: 2, customers: 1, quotas: 2, settings: 0, cashboxes: 0 };
  await runBootstrap({ db, request: fakeServer(sizes).request, deviceId: 'd', branchId: 'b' });
  // The branch has been selling since the first bootstrap: on_hand is the shelf it actually holds.
  db.prepare('update stock_balances set on_hand=1 where variant_id=?').run(id(1));
  resetBootstrapProgress(db);
  await runBootstrap({ db, request: fakeServer(sizes).request, deviceId: 'd', branchId: 'b' });
  const row = (v: string) => db.prepare('select on_hand, offline_quota from stock_balances where variant_id=?').get(v) as any;
  assert.equal(row(id(1)).on_hand, 1, 'the shelf the branch counted must survive a re-bootstrap');
  assert.equal(row(id(1)).offline_quota, 5, 'the quota still comes down from the cloud');
});

test('an older server that has never heard of settings or cashboxes does not fail the bootstrap', async () => {
  wipe(); resetBootstrapProgress(db);
  const server = fakeServer({ models: 2, variants: 3, customers: 1, quotas: 1 }, { noSettings: true });
  await runBootstrap({ db, request: server.request, deviceId: 'd', branchId: 'b' });
  assert.equal(getState(db, 'bootstrapped'), '1', 'the till still becomes ready');
  assert.equal(getState(db, 'bootstrap_done_settings'), '1', 'the refused entity is marked done, not retried forever');
  assert.equal(getState(db, 'bootstrap_done_cashboxes'), '1');
  assert.equal(count('products'), 2);
});

test('a server that sends settings but not cashboxes does not claim the settings never arrived', async () => {
  wipe(); resetBootstrapProgress(db);
  // Only cashboxes is unknown to this server; settings arrives normally.
  const server = fakeServer({ models: 1, variants: 1, customers: 1, quotas: 1, settings: 2 });
  const withCashboxRefusal = async (p: string, init?: any) => {
    if (p.includes('entity=cashboxes')) throw Object.assign(new Error('unknown entity'), { status: 404 });
    return server.request(p, init);
  };
  await runBootstrap({ db, request: withCashboxRefusal as any, deviceId: 'd', branchId: 'b' });
  assert.equal(getState(db, 'bootstrapped'), '1');
  assert.equal(getState(db, 'bootstrap_done_cashboxes'), '1');
  assert.equal(getState(db, 'bootstrap_settings_unsupported'), undefined, 'settings arrived, so nothing may say they did not');
  assert.equal(count('products'), 1);
});
