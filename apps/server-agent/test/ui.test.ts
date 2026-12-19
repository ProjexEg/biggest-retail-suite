// The management screen's own doors, and where the backup key is allowed to land.
//
// The hole: /ui/api/operator/* answered anyone who could reach the loopback port - a page open in a browser on the
// same PC could sign the server in as a company account - and the backup key was written inside the backup folder,
// so one copied folder held both the encrypted dumps and the key that opens them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { loadConfig, saveConfig } from '../src/config.js';
import { uiRouter, keyExportDirectory } from '../src/ui.js';
import { DeviceStore } from '../src/devices.js';
import { FakeDb, serve } from './helpers.js';

const PASSWORD = 'a-long-enough-password';

async function build() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-ui-test-'));
  process.env.SERVER_CONFIG_DIR = path.join(root, 'config');
  const cfg = loadConfig();
  cfg.backupDir = path.join(root, 'backups');
  cfg.dataDir = path.join(root, 'data');
  fs.mkdirSync(cfg.backupDir, { recursive: true });
  saveConfig(cfg);

  const db = new FakeDb();
  db.enrolmentTable = true;
  db.enrolment.set('pos-shop-9', { device_id: 'pos-shop-9', company_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', branch_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', device_name: 'كاشير 1', requested_at: new Date().toISOString(), approved_at: null, rejected_at: null });

  const app = express();
  app.use(uiRouter({
    config: cfg,
    health: async () => ({ ok: true }),
    listBackups: () => [],
    runBackup: async () => ({}),
    verifyBackup: async () => ({}),
    restoreBackup: async () => ({}),
    testDatabase: async () => 'ok',
    logs: () => [],
    restart: () => undefined,
    replicaStatus: async () => ({}),
    replicaStart: async () => ({}),
    replicaStop: async () => ({}),
    devices: new DeviceStore(db.pool),
  }));
  return { root, cfg, app };
}

async function signIn(url: string): Promise<string> {
  const response = await fetch(`${url}/ui/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  assert.equal(response.status, 200);
  const header = response.headers.get('set-cookie') || '';
  return header.split(';')[0];
}

test('the operator account endpoints refuse a request that is not signed in on this screen', async () => {
  const { root, app } = await build();
  const { url, close } = await serve(app);
  try {
    assert.equal((await fetch(`${url}/ui/api/operator/status`)).status, 401);
    assert.equal((await fetch(`${url}/ui/api/operator/sign-out`, { method: 'POST' })).status, 401);
    const signInAttempt = await fetch(`${url}/ui/api/operator/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'whatever-long' }) });
    assert.equal(signInAttempt.status, 401, 'a page in a browser on this PC cannot sign the server in as a company account');

    const cookie = await signIn(url);
    const status = await fetch(`${url}/ui/api/operator/status`, { headers: { cookie } });
    assert.equal(status.status, 200, 'the screen itself still works');
  } finally { await close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('the backup key file is written outside the backup folder and is not echoed in the answer', async () => {
  const { root, cfg, app } = await build();
  const { url, close } = await serve(app);
  try {
    const cookie = await signIn(url);
    const response = await fetch(`${url}/ui/api/backup-key/export`, { method: 'POST', headers: { cookie } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.key, undefined, 'the key does not travel in the response');

    const relative = path.relative(path.resolve(cfg.backupDir), path.resolve(body.file));
    assert.ok(relative.startsWith('..') || path.isAbsolute(relative), `the key file must not sit among the backups: ${body.file}`);
    assert.equal(fs.existsSync(body.file), true);
    assert.equal(fs.statSync(body.file).mode & 0o777, 0o600);
    assert.match(fs.readFileSync(body.file, 'utf8'), new RegExp(loadConfig().backupEncryptionKey.slice(0, 16)));

    fs.rmSync(body.file, { force: true });
  } finally { await close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('the key folder never resolves into the backup folder', () => {
  const home = os.homedir();
  const inside = keyExportDirectory(home);
  const relative = path.relative(path.resolve(home), path.resolve(inside));
  assert.ok(relative.startsWith('..') || path.isAbsolute(relative), 'a backup folder covering the home folder still does not take the key with it');
});

test('the machines waiting for approval are listed only to the signed-in screen', async () => {
  const { root, app } = await build();
  const { url, close } = await serve(app);
  try {
    assert.equal((await fetch(`${url}/ui/api/devices`)).status, 401);
    const cookie = await signIn(url);
    const response = await fetch(`${url}/ui/api/devices`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.pending.length, 1);
    assert.equal(body.pending[0].deviceId, 'pos-shop-9');

    const approve = await fetch(`${url}/ui/api/devices/pos-shop-9/approve`, { method: 'POST', headers: { cookie } });
    assert.equal(approve.status, 200);
  } finally { await close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('a session cookie that was never issued does not open the screen', async () => {
  const { root, app } = await build();
  const { url, close } = await serve(app);
  try {
    const fake = `sa_session=${crypto.randomBytes(32).toString('hex')}`;
    assert.equal((await fetch(`${url}/ui/api/state`, { headers: { cookie: fake } })).status, 401);
  } finally { await close(); fs.rmSync(root, { recursive: true, force: true }); }
});
