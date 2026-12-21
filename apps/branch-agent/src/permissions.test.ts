// The three answers the branch program has to tell apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permVerdict } from './permissions.js';

test('a matrix that arrived and holds the key says yes', () => {
  assert.equal(permVerdict({ permissions: ['sales.create', 'sales.view'] }, 'sales.create', 'deny'), true);
});

test('a matrix that arrived and does not hold the key says no, even for a till action', () => {
  // This is the case that sold anyway: the account held no keys at all, and an empty matrix used to mean "unknown".
  assert.equal(permVerdict({ permissions: [] }, 'sales.create', 'allow'), false);
  assert.equal(permVerdict({ permissions: ['sales.view'] }, 'sales.create', 'allow'), false);
});

test('a matrix that never arrived follows the route: the till trades, the office does not', () => {
  assert.equal(permVerdict({ permissions: null }, 'sales.create', 'allow'), true, 'a sale is not refused because a setting never synced');
  assert.equal(permVerdict({ permissions: null }, 'catalog.manage', 'deny'), false, 'a price is not changed on an unread matrix');
  assert.equal(permVerdict(null, 'server.backup_run', 'deny'), false, 'no account at all is a refusal');
});
