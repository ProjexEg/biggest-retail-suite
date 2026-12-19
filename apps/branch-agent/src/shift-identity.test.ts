import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftIdToUse } from './shift-identity.js';

/**
 * One shift per branch per day: the office's id is the only one the cloud accepts. A till that kept its own would
 * have its close refused as SHIFT_NOT_FOUND and the drawer's money would never reach the office.
 */
const cloud = (id: string) => ({ id });
const LOCAL = '11111111-1111-4111-8111-111111111111';
const OFFICE = '22222222-2222-4222-8222-222222222222';

test('a till adopts the office shift id, never one of its own', () => {
  assert.equal(shiftIdToUse(LOCAL, cloud(OFFICE)), OFFICE);
});

test('an id that already matches is kept as it is', () => {
  assert.equal(shiftIdToUse(OFFICE, cloud(OFFICE)), OFFICE);
});

test('with no shift on the office side the till keeps its own', () => {
  assert.equal(shiftIdToUse(LOCAL, null), LOCAL);
  assert.equal(shiftIdToUse(LOCAL, undefined), LOCAL);
  assert.equal(shiftIdToUse(LOCAL, { id: '' }), LOCAL);
  assert.equal(shiftIdToUse(LOCAL, { id: '   ' }), LOCAL);
});

test('an office id with surrounding spaces is trimmed, not taken literally', () => {
  assert.equal(shiftIdToUse(LOCAL, { id: ` ${OFFICE} ` }), OFFICE);
});
