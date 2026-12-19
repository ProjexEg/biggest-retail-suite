// Two gates the counter depends on, pinned where they live.
//
// 1) The reprint cap (returns.max_reprints) counted the thermal receipt only, so the same duplicate invoice could be
//    printed from the A4 path with nothing counting it.
// 2) A sale with no session was written with an empty cashier column: the invoice existed, the person who rang it
//    did not. The route now names the last account that signed in on this device, and refuses a device that never
//    saw a sign-in rather than writing an anonymous invoice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = fs.readFileSync(path.join(here, 'server.ts'), 'utf8');

test('the A4 invoice path obeys the same reprint counter', () => {
  const route = server.split("app.post('/v1/prints/invoice'")[1]?.split('\napp.')[0] || '';
  assert.ok(route.includes('reprintCap()'), 'the A4 path asks for the cap');
  assert.ok(route.includes('reprintRefusal('), 'and refuses with the sentence that names the limit');
  assert.ok(route.indexOf('reprintCap()') < route.indexOf('insert into sale_prints'), 'the refusal comes before anything is recorded');
});

test('a sale always carries a cashier, or it does not happen', () => {
  const route = server.split("app.post('/v1/sales'")[1]?.split('\napp.')[0] || '';
  assert.match(route, /lastActiveSession\?\.staff/, 'no session in the request falls back to the last account on this device');
  assert.match(route, /SIGN_IN_REQUIRED/, 'a device that never saw a sign-in refuses the sale');
  assert.ok(route.indexOf('mayRingSale(') < route.indexOf('createSale('), 'the selling key is asked before the invoice is written');
});
