// What the console does before it can draw, and what it no longer does.
//
// Every REST call to this database costs roughly a second, so a round trip removed from the boot path is a second the
// person does not wait. These guards hold the three that were removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const component = (p: string) => readFileSync(new URL(`../components/${p}`, import.meta.url), 'utf8');

test('the system checks wait for a drawn screen', () => {
  // run_system_checks is the heaviest call the console makes; it used to run before the badge, on the boot path.
  const bell = component('notification-bell.tsx');
  const checksAt = bell.indexOf("db.rpc('run_system_checks')");
  const countAt = bell.indexOf('void refreshCount()');
  assert.ok(checksAt > 0 && countAt > 0, 'the bell still refreshes its count and runs the checks');
  assert.ok(countAt < checksAt, 'the badge is read before the checks run');
  assert.match(bell, /setTimeout\(r, 8000\)/, 'the checks are deferred');
});

test('the two permission reads are kept for the session', () => {
  const dashboard = component('dashboard.tsx');
  assert.match(dashboard, /readSessionPerms\('caller',profile\.id\)/, 'caller_permissions is read once per session');
  assert.match(dashboard, /writeSessionPerms\('caller'/, 'and written for the next screen');
  assert.match(dashboard, /readSessionPerms\('effective',profile\.id\)/, 'effective_permissions too');
});

test('the storefront panel takes the profile the console already holds', () => {
  const dashboard = component('dashboard.tsx');
  assert.match(dashboard, /initialProfile=\{profile\?/, 'the console hands its profile over');
  const panel = component('storefront-settings-panel.tsx');
  assert.match(panel, /let me = initialProfile \?\? null;/, 'the panel uses it instead of reading the session again');
  assert.match(panel, /if \(!me\) \{/, 'and still reads the session when it is opened on its own');
});
