// Every write route in the branch program asks for a key, the permissions screen opens with no internet, and the
// program answers the shop's own network.
//
// Until this file, only the sale and the return asked the office's matrix; the rest of the write routes checked that
// somebody was signed in and nothing else, so an account the office gave no keys could open a drawer, receive stock,
// change a price and take a backup. And the program bound itself to 127.0.0.1, which no other device can reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = fs.readFileSync(path.join(here, 'server.ts'), 'utf8');
const mirror = fs.readFileSync(path.join(here, 'mirror.ts'), 'utf8');

/** The body of one route: from its definition to the next `app.` line. */
const route = (path: string) => server.split(`app.post('${path}'`)[1]?.split('\napp.')[0] || '';
const getRoute = (path: string) => server.split(`app.get('${path}'`)[1]?.split('\napp.')[0] || '';

const GUARDED: Array<[string, string]> = [
  ['/v1/sales/:id/void', 'sales.create'],
  ['/v1/customers', 'customers.create'],
  ['/v1/shifts/open', 'sales.create'],
  ['/v1/shifts/close', 'sales.create'],
  ['/v1/stock/receipt', 'stock.intake'],
  ['/v1/stock/supplier-return', 'stock.intake'],
  ['/v1/stock/count', 'stock.adjust'],
  ['/v1/cash/movement', 'sales.create'],
  ['/v1/backup/snapshot', 'server.backup_run'],
  ['/v1/receipt/template', 'settings.manage'],
  ['/v1/catalog/models', 'catalog.manage'],
  ['/v1/catalog/models/:id/save', 'catalog.manage'],
  ['/v1/catalog/models/:id/delete', 'catalog.manage'],
  ['/v1/cloud/transfers', 'stock.transfer'],
  ['/v1/cloud/orders/:id/status', 'orders.manage'],
  ['/v1/cloud/shifts/:id/review', 'shifts.review'],
  ['/v1/cloud/shifts/:id/force-close', 'shifts.force_close'],
  ['/v1/prints/invoice', 'sales.create'],
];

test('every write route asks for the key the office can grant', () => {
  for (const [path, key] of GUARDED) {
    const body = route(path);
    assert.ok(body, `${path} is not a route in server.ts`);
    assert.ok(body.includes(`requirePerm(req, res, '${key}'`), `${path} does not ask for ${key}`);
    const guardAt = body.indexOf('requirePerm(');
    const writeAt = Math.min(...['createSale(', 'db.prepare(', 'rpc(', 'selectRows('].map((m) => {
      const at = body.indexOf(m); return at < 0 ? Number.MAX_SAFE_INTEGER : at;
    }));
    assert.ok(guardAt < writeAt, `${path} writes before it asks for the key`);
  }
});

test('a refused write names the key, and the answer is 403', () => {
  const fn = server.split('function requirePerm(')[1]?.split('\n}')[0] || '';
  assert.match(fn, /status\(401\)/, 'no session is a sign-in, not a refusal');
  assert.match(fn, /status\(403\)/, 'a missing key is a refusal');
  assert.match(fn, /key,/, 'the refusal carries the key');
});

test('the route guard uses the shared verdict', () => {
  // The rule itself is tested in permissions.test.ts, on the three cases; this proves the routes go through it.
  assert.match(server, /const holdsPerm = permVerdict;/, 'the guard asks the shared verdict');
  assert.match(server, /if \(!holdsPerm\(session\.staff, key, policy\)\)/, 'a false verdict is the refusal');
});

test('the permissions screen answers from the copy when there is no internet', () => {
  const body = getRoute('/v1/cloud/permission-requests') || '';
  assert.ok(body.includes("readMirror<any>('permission_grants')"), 'the screen falls back to the mirrored rows');
  assert.match(mirror, /permission_grants: 'permission_grants\?select=/, 'the rows are mirrored in the first place');
  assert.match(mirror, /'permission_grants';/, 'the mirror knows the table');
});

test('the program answers the shop network, not only its own machine', () => {
  assert.doesNotMatch(server, /app\.listen\(port, '127\.0\.0\.1'/, 'bound to loopback no other device can reach the till');
  assert.match(server, /const listenHost = process\.env\.BRANCH_LISTEN_HOST \|\| '0\.0\.0\.0'/, 'the address is a setting and defaults to the LAN');
  assert.match(server, /app\.listen\(port, listenHost/, 'the server listens on that address');
});
