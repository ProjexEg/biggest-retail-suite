// Applying the app's schema to the shop's database.
//
// The hole: POST /v1/lan/schema/apply ran for anyone. It creates the company's tables in whatever database the
// server is pointed at, and it could adopt a database as "already migrated" without looking at it.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { lanRouter } from '../src/lan.js';
import { FakeDb, serve } from './helpers.js';

function setup(admin?: express.RequestHandler, apply?: (adopt: boolean) => Promise<any>) {
  const db = new FakeDb();
  const calls: boolean[] = [];
  const app = express();
  app.use(express.json());
  app.use(lanRouter({
    pool: db.pool,
    verifyOwner: async () => null,
    ...(admin ? { requireAdmin: admin } : {}),
    applySchema: apply || (async (adopt: boolean) => { calls.push(adopt); return { ok: true, serverVersion: '17.5', applied: ['0001_core.sql'], skipped: [], adopted: adopt }; }),
  }));
  return { app, calls };
}

test('without an administrator the schema is not applied', async () => {
  const { app, calls } = setup();
  const { url, close } = await serve(app);
  try {
    const response = await fetch(`${url}/v1/lan/schema/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 403);
    assert.deepEqual(calls, [], 'nothing ran');
  } finally { await close(); }
});

test('an administrator is refused too when the guard says no', async () => {
  const deny: express.RequestHandler = (_req, res) => { res.status(401).json({ error: 'ADMIN_REQUIRED' }); };
  const { app, calls } = setup(deny);
  const { url, close } = await serve(app);
  try {
    const response = await fetch(`${url}/v1/lan/schema/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 401);
    assert.deepEqual(calls, []);
  } finally { await close(); }
});

test('an administrator applies the schema, and adoption has to be asked for', async () => {
  const allow: express.RequestHandler = (_req, _res, next) => next();
  const { app, calls } = setup(allow);
  const { url, close } = await serve(app);
  try {
    const plain = await fetch(`${url}/v1/lan/schema/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(plain.status, 200);
    const adopted = await fetch(`${url}/v1/lan/schema/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ adopt: true }) });
    assert.equal(adopted.status, 200);
    assert.deepEqual(calls, [false, true], 'adoption is never assumed');
  } finally { await close(); }
});

test('a failed apply answers 422 rather than looking like success', async () => {
  const allow: express.RequestHandler = (_req, _res, next) => next();
  const { app } = setup(allow, async () => ({ ok: false, serverVersion: '17.5', applied: [], skipped: [], error: 'SCHEMA_NOT_RECORDED' }));
  const { url, close } = await serve(app);
  try {
    const response = await fetch(`${url}/v1/lan/schema/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error, 'SCHEMA_NOT_RECORDED');
  } finally { await close(); }
});
