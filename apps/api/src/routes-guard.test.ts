import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Every door under /v1/admin must open with a session and a role check, and every door that speaks for a till must
// open with the device's own token. The route table is read from the source rather than restated here, so a route
// added tomorrow is covered the moment it is written - the failure this guards against is a new admin endpoint that
// copies its neighbours' shape but forgets their first two lines.
const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, 'index.ts'), 'utf8').split('\n');

type Route = { method: string; path: string; body: string };
const routes: Route[] = [];
source.forEach((line, index) => {
  const match = line.match(/app\.(get|post|patch|put|delete)\('([^']+)'/);
  if (!match) return;
  routes.push({ method: match[1], path: match[2], body: source.slice(index, index + 12).join('\n') });
});

const ADMIN_GUARDS = ['authorizedCompanyAdmin', 'authorizedStorefrontEditor'];

test('every /v1/admin route checks a session and a role before it touches the database', () => {
  const admin = routes.filter(route => route.path.startsWith('/v1/admin/'));
  assert.ok(admin.length >= 15, `expected the admin surface to be found, saw ${admin.length} routes`);
  const unguarded = admin.filter(route => !ADMIN_GUARDS.some(guard => route.body.includes(guard)));
  assert.deepEqual(unguarded.map(route => `${route.method.toUpperCase()} ${route.path}`), []);
});

test('every route that acts for a till checks the device token', () => {
  const device = routes.filter(route => route.path.startsWith('/v1/device/') || route.path.startsWith('/v1/sync/push') || route.path.startsWith('/v1/sync/pull') || route.path.startsWith('/v1/sync/bootstrap') || route.path.startsWith('/v1/backup/'));
  assert.ok(device.length >= 4, `expected the device surface to be found, saw ${device.length} routes`);
  const unguarded = device.filter(route => !/token_hash|X-Device-Token|x-device-token|X-Backup-Token|BACKUP_REPORT_TOKEN|authorizedDevice/.test(route.body));
  assert.deepEqual(unguarded.map(route => `${route.method.toUpperCase()} ${route.path}`), []);
});

test('the storefront routes never reach for the service key without going through dbFor', () => {
  const store = routes.filter(route => route.path.startsWith('/v1/store'));
  assert.ok(store.length >= 5, `expected the storefront surface to be found, saw ${store.length} routes`);
  const bypass = store.filter(route => route.body.includes('SUPABASE_SECRET_KEY') || route.body.includes('SUPABASE_SERVICE_ROLE_KEY'));
  assert.deepEqual(bypass.map(route => `${route.method.toUpperCase()} ${route.path}`), []);
});

test('a branch\'s name and status are an admin call, whichever screen sends them', () => {
  const text = source.join('\n');
  // The store screen owns the two printed lines; the branch record belongs to the branches screen. The route accepts
  // either shape, and it refuses the identity half to anyone who is not an admin - so one screen cannot undo the other.
  assert.match(text, /BRANCH_IDENTITY_IS_ADMIN_WORK/);
  assert.match(text, /identity && !\['super_admin', 'admin'\]\.includes\(String\(auth\.profile\.role\)\)/);
  assert.match(text, /name: z\.string\(\)\.trim\(\)\.min\(2\)\.max\(100\)\.optional\(\)/);
  assert.match(text, /NOTHING_TO_UPDATE/);
});
