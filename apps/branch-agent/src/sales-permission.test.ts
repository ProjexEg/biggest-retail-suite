// The office's matrix had a `sales.create` key since 0215 and the selling route never asked for it: the only gate
// was "a shift is open", so an account the office gave no selling key rang invoices anyway. A matrix that never
// arrived still fails open - refusing a sale because a setting never synced is worse than a withheld key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = fs.readFileSync(path.join(here, 'server.ts'), 'utf8');

test('ringing a sale asks for sales.create', () => {
  const route = server.split("app.post('/v1/sales'")[1]?.split("\napp.")[0] || '';
  assert.ok(route.includes('mayRingSale('), 'the selling route checks the selling key');
  assert.ok(route.includes("key: 'sales.create'"), 'the refusal names the key the office can grant');
  assert.ok(route.indexOf('mayRingSale(') < route.indexOf('createSale('), 'the check runs before anything is written');
});

test('an empty matrix fails open, a matrix without the key does not', () => {
  const fn = server.split('function mayRingSale(')[1]?.split('\n}')[0] || '';
  assert.match(fn, /held\.length === 0\) return true/, 'no matrix is not permission to stop the counter');
  assert.match(fn, /includes\('sales\.create'\)/, 'a matrix that arrived is enforced exactly');
});
