// Joining the shop's network.
//
// The hole: POST /v1/lan/devices/register answered anyone. A machine on the shop's wifi named a branch, made up a
// token, and from that moment it could push invoices into that branch. These tests hold the door: nothing that
// arrives without an account behind it, or without a person at the server PC, ever gets a token that works.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { lanRouter } from '../src/lan.js';
import { DeviceStore } from '../src/devices.js';
import { FakeDb, serve } from './helpers.js';

const COMPANY = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const BRANCH = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const OTHER_BRANCH = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

function setup(options: { owner?: (token: string) => Promise<any> } = {}) {
  const db = new FakeDb();
  db.branches = [
    { id: BRANCH, company_id: COMPANY, active: true },
    { id: OTHER_BRANCH, company_id: COMPANY, active: true },
  ];
  const app = express();
  app.use(express.json());
  app.use(lanRouter({ pool: db.pool, verifyOwner: options.owner || (async () => null) }));
  return { db, app };
}

const newToken = () => crypto.randomBytes(32).toString('hex');
const deviceId = (suffix: string) => `pos-shop-${suffix}`;

async function register(url: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return fetch(`${url}/v1/lan/devices/register`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
}

async function push(url: string, body: Record<string, unknown>, token: string) {
  return fetch(`${url}/v1/lan/sync/push`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-device-token': token }, body: JSON.stringify(body),
  });
}

const saleBatch = (id: string) => ({
  deviceId: id, branchId: BRANCH,
  events: [{ id: crypto.randomUUID(), type: 'sale.created', payload: { invoiceNo: 'INV-1', totalMinor: 5000 }, createdAt: new Date().toISOString() }],
});

test('a machine with no account behind it gets no working token', async () => {
  const { db, app } = setup();
  const { url, close } = await serve(app);
  try {
    const id = deviceId('stranger');
    const token = newToken();
    const registered = await register(url, { deviceId: id, token, branchId: BRANCH, deviceName: 'not-a-till' });
    assert.equal(registered.status, 202, 'a machine that cannot show an account is queued, not admitted');
    const body = await registered.json();
    assert.equal(body.pending, true);
    assert.equal(db.devices.has(id), false, 'nothing is written to the device table before a person approves it');

    const refused = await push(url, saleBatch(id), token);
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).error, 'DEVICE_NOT_APPROVED', 'the token it made up does not move a single event');
  } finally { await close(); }
});

test('an expired or forged session is refused outright', async () => {
  const { app } = setup({ owner: async () => null });
  const { url, close } = await serve(app);
  try {
    const response = await register(url, { deviceId: deviceId('forged'), token: newToken(), branchId: BRANCH }, { authorization: 'Bearer not-a-real-session' });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, 'REGISTRATION_TOKEN_INVALID');
  } finally { await close(); }
});

test('a machine that signs in as a branch account is admitted to that branch and can push', async () => {
  const owner = async () => ({ userId: 'u1', email: 'till@biggest-eg.com', companyId: COMPANY, branchId: BRANCH, role: 'cashier' });
  const { db, app } = setup({ owner });
  const { url, close } = await serve(app);
  try {
    const id = deviceId('real');
    const token = newToken();
    const registered = await register(url, { deviceId: id, token, branchId: BRANCH }, { authorization: 'Bearer session-ok' });
    assert.equal(registered.status, 200);
    const body = await registered.json();
    assert.equal(body.approved, true);
    assert.equal(db.devices.get(id)?.branch_id, BRANCH);

    const pushed = await push(url, saleBatch(id), token);
    assert.equal(pushed.status, 200, 'the legitimate path still works');
    assert.equal((await pushed.json()).ok, true);
  } finally { await close(); }
});

test('a branch account cannot register a machine onto another branch', async () => {
  const owner = async () => ({ userId: 'u1', email: 'till@biggest-eg.com', companyId: COMPANY, branchId: BRANCH, role: 'cashier' });
  const { app } = setup({ owner });
  const { url, close } = await serve(app);
  try {
    const response = await register(url, { deviceId: deviceId('wrongbranch'), token: newToken(), branchId: OTHER_BRANCH }, { authorization: 'Bearer session-ok' });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'REGISTRATION_BRANCH_MISMATCH');
  } finally { await close(); }
});

test('an account from another company cannot register here', async () => {
  const owner = async () => ({ userId: 'u2', email: 'x@other.example', companyId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', branchId: BRANCH, role: 'cashier' });
  const { app } = setup({ owner });
  const { url, close } = await serve(app);
  try {
    const response = await register(url, { deviceId: deviceId('othercompany'), token: newToken(), branchId: BRANCH }, { authorization: 'Bearer session-ok' });
    assert.equal(response.status, 403);
  } finally { await close(); }
});

test('a machine already on the network keeps working after a restart', async () => {
  const { db, app } = setup();
  const { url, close } = await serve(app);
  try {
    const id = deviceId('known');
    const token = newToken();
    db.devices.set(id, { id, company_id: COMPANY, branch_id: BRANCH, token_hash: crypto.createHash('sha256').update(token).digest('hex'), active: true });
    const response = await register(url, { deviceId: id, token, branchId: BRANCH, deviceName: 'الكاشير' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).approved, true);
    assert.equal((await push(url, saleBatch(id), token)).status, 200);
  } finally { await close(); }
});

test('another machine cannot take over a known device id with its own token', async () => {
  const { db, app } = setup();
  const { url, close } = await serve(app);
  try {
    const id = deviceId('known2');
    db.devices.set(id, { id, company_id: COMPANY, branch_id: BRANCH, token_hash: crypto.createHash('sha256').update(newToken()).digest('hex'), active: true });
    const response = await register(url, { deviceId: id, token: newToken(), branchId: BRANCH });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'DEVICE_ALREADY_REGISTERED');
  } finally { await close(); }
});

test('a person at the server PC admits a machine that had no account', async () => {
  const { db, app } = setup();
  const { url, close } = await serve(app);
  try {
    const id = deviceId('approve');
    const token = newToken();
    assert.equal((await register(url, { deviceId: id, token, branchId: BRANCH })).status, 202);
    assert.equal((await push(url, saleBatch(id), token)).status, 403);

    const approved = await new DeviceStore(db.pool).approve(id, 'server-ui:127.0.0.1');
    assert.equal(approved, true, 'the approval list admits it');
    const pushed = await push(url, saleBatch(id), token);
    assert.equal(pushed.status, 200);
  } finally { await close(); }
});

test('a machine a person refused stays refused', async () => {
  const { db, app } = setup();
  const { url, close } = await serve(app);
  try {
    const id = deviceId('refused');
    const token = newToken();
    assert.equal((await register(url, { deviceId: id, token, branchId: BRANCH })).status, 202);
    await new DeviceStore(db.pool).reject(id);
    const again = await register(url, { deviceId: id, token, branchId: BRANCH });
    assert.equal(again.status, 403);
    assert.equal((await again.json()).error, 'DEVICE_REFUSED');
    assert.equal((await push(url, saleBatch(id), token)).status, 403);
  } finally { await close(); }
});

test('a registration naming a branch that does not exist is refused', async () => {
  const { app } = setup();
  const { url, close } = await serve(app);
  try {
    const response = await register(url, { deviceId: deviceId('nobranch'), token: newToken(), branchId: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' });
    assert.equal(response.status, 404);
  } finally { await close(); }
});
