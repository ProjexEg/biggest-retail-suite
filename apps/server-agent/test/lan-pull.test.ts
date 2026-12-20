// The change feed a branch's tills read.
//
// The hole: /v1/lan/sync/pull answered with the whole company's change_log. A till at one branch learned the other
// branches' quotas and cashboxes, and every customer in the company, from the shop's own server.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { lanRouter } from '../src/lan.js';
import { FakeDb, serve } from './helpers.js';

const COMPANY = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const BRANCH = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

function setup() {
  const db = new FakeDb();
  const token = crypto.randomBytes(32).toString('hex');
  db.devices.set('pos-shop-1', { id: 'pos-shop-1', company_id: COMPANY, branch_id: BRANCH, token_hash: hash(token), active: true });
  db.sales = [{ customer_id: 'f0000000-0000-0000-0000-000000000001', branch_id: BRANCH }];
  db.changeLog = [
    { seq: 1, company_id: COMPANY, entity: 'models', entity_id: '10000000-0000-0000-0000-000000000001', operation: 'UPDATE', payload: { id: 'm1' }, created_at: '2026-12-19T00:00:00Z' },
    { seq: 2, company_id: COMPANY, entity: 'branch_offline_quotas', entity_id: '20000000-0000-0000-0000-000000000001', operation: 'UPDATE', payload: { branch_id: BRANCH }, created_at: '2026-12-19T00:00:01Z' },
    { seq: 3, company_id: COMPANY, entity: 'branch_offline_quotas', entity_id: '20000000-0000-0000-0000-000000000002', operation: 'UPDATE', payload: { branch_id: OTHER }, created_at: '2026-12-19T00:00:02Z' },
    { seq: 4, company_id: COMPANY, entity: 'cashboxes', entity_id: '30000000-0000-0000-0000-000000000001', operation: 'INSERT', payload: { branch_id: OTHER, name: 'خزنة فرع تاني' }, created_at: '2026-12-19T00:00:03Z' },
    { seq: 5, company_id: COMPANY, entity: 'customers', entity_id: 'f0000000-0000-0000-0000-000000000001', operation: 'UPDATE', payload: { id: 'c1' }, created_at: '2026-12-19T00:00:04Z' },
    { seq: 6, company_id: COMPANY, entity: 'customers', entity_id: 'f0000000-0000-0000-0000-000000000002', operation: 'UPDATE', payload: { id: 'c2' }, created_at: '2026-12-19T00:00:05Z' },
  ];
  const app = express();
  app.use(express.json());
  app.use(lanRouter({ pool: db.pool, verifyOwner: async () => null }));
  return { db, token, app };
}

test('a branch reads its own rows and the company catalogue, and nothing of the other branches', async () => {
  const { db, token, app } = setup();
  const { url, close } = await serve(app);
  try {
    const response = await fetch(`${url}/v1/lan/sync/pull?deviceId=pos-shop-1&cursor=0`, { headers: { 'x-device-token': token } });
    assert.equal(response.status, 200);
    const body = await response.json();
    const seen = body.changes.map((row: any) => `${row.entity}:${row.seq}`);
    assert.deepEqual(seen, ['models:1', 'branch_offline_quotas:2', 'customers:5'], 'the catalogue, this branch\'s quota, this branch\'s customer');

    const pull = db.queries.find((query) => query.sql.includes('from public.change_log'))!;
    assert.match(pull.sql, /payload->>'branch_id' = \$3/, 'the branch is in the statement, not filtered afterwards');
    assert.equal(pull.params[2], BRANCH);
  } finally { await close(); }
});

test('the pull still refuses a device with no token, or the wrong one', async () => {
  const { app } = setup();
  const { url, close } = await serve(app);
  try {
    const none = await fetch(`${url}/v1/lan/sync/pull?deviceId=pos-shop-1&cursor=0`);
    assert.equal(none.status, 401);
    const wrong = await fetch(`${url}/v1/lan/sync/pull?deviceId=pos-shop-1&cursor=0`, { headers: { 'x-device-token': 'x'.repeat(64) } });
    assert.equal(wrong.status, 403);
  } finally { await close(); }
});

test('a cursor in the middle of the feed still answers with what the branch may see', async () => {
  const { token, app } = setup();
  const { url, close } = await serve(app);
  try {
    const response = await fetch(`${url}/v1/lan/sync/pull?deviceId=pos-shop-1&cursor=4`, { headers: { 'x-device-token': token } });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.changes.map((row: any) => row.seq), [5]);
    assert.equal(body.nextCursor, 5);

    // Past the end: nothing to send, and the cursor stays where it is rather than jumping over rows the till
    // was never allowed to see.
    const empty = await fetch(`${url}/v1/lan/sync/pull?deviceId=pos-shop-1&cursor=6`, { headers: { 'x-device-token': token } });
    const emptyBody = await empty.json();
    assert.deepEqual(emptyBody.changes, []);
    assert.equal(emptyBody.nextCursor, 6);
  } finally { await close(); }
});
