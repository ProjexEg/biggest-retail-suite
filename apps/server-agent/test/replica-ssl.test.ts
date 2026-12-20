// The connection that copies the cloud database down to the shop.
//
// The hole: `ssl: { rejectUnauthorized: false }` on the cloud pool. The password that opens the company's database
// travelled over a connection that would have accepted a certificate from anyone sitting in the middle of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloudSslOptions } from '../src/replica.js';

test('the cloud connection checks its certificate', () => {
  const ssl = cloudSslOptions('postgresql://user:pass@db.example.supabase.co:5432/postgres');
  assert.deepEqual(ssl, { rejectUnauthorized: true });
});

test('a local database stays unencrypted', () => {
  assert.equal(cloudSslOptions('postgresql://postgres@127.0.0.1:5432/postgres'), false);
  assert.equal(cloudSslOptions('postgresql://postgres@localhost:5432/postgres'), false);
  assert.equal(cloudSslOptions('postgresql://user:pass@db.example.com/postgres?sslmode=disable'), false);
});

test('a private certificate authority is used when one is named', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'server-ca-')), 'ca.pem');
  fs.writeFileSync(file, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n');
  try {
    process.env.CLOUD_DB_SSL_CA = file;
    const ssl = cloudSslOptions('postgresql://user:pass@db.internal.example:5432/postgres');
    assert.equal(ssl && ssl.rejectUnauthorized, true);
    assert.match(String(ssl && ssl.ca), /BEGIN CERTIFICATE/);
  } finally {
    delete process.env.CLOUD_DB_SSL_CA;
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});

test('a CA that cannot be read is an error, not permission to trust everyone', () => {
  process.env.CLOUD_DB_SSL_CA = '/nonexistent/ca.pem';
  try {
    assert.throws(() => cloudSslOptions('postgresql://user:pass@db.internal.example:5432/postgres'), /CLOUD_DB_SSL_CA/);
  } finally { delete process.env.CLOUD_DB_SSL_CA; }
});

test('turning verification off takes an explicit setting', () => {
  process.env.CLOUD_DB_SSL_INSECURE = '1';
  try {
    assert.deepEqual(cloudSslOptions('postgresql://user:pass@db.example.supabase.co:5432/postgres'), { rejectUnauthorized: false });
  } finally { delete process.env.CLOUD_DB_SSL_INSECURE; }
});
