import test from 'node:test';
import assert from 'node:assert/strict';
import { transferOutcome } from './transfer-result';

/**
 * The defect this pins: «اعتماد» reported success while the transfer stayed «مسودة». A screen may only claim what the
 * row says after the call, and a call that changed nothing has to be told as such.
 */
test('an approval that left the row approved is a success', () => {
  assert.deepEqual(transferOutcome('approve', { status: 'approved' }), { ok: true, message: 'اعتماد التحويل تم.' });
});

test('an approval that left the row a draft is a failure, and names the status it found', () => {
  const out = transferOutcome('approve', { status: 'draft' });
  assert.equal(out.ok, false);
  assert.match(out.message, /مسودة/);
  assert.match(out.message, /ما اتنفذش/);
});

test('each action is judged by the status it is supposed to leave', () => {
  assert.equal(transferOutcome('dispatch', { status: 'in_transit' }).ok, true);
  assert.equal(transferOutcome('dispatch', { status: 'approved' }).ok, false);
  assert.equal(transferOutcome('receive', { status: 'partially_received' }).ok, true);
  assert.equal(transferOutcome('receive', { status: 'completed' }).ok, true);
  assert.equal(transferOutcome('receive', { status: 'in_transit' }).ok, false);
  assert.equal(transferOutcome('refuse', { status: 'cancelled' }).ok, true);
});

test('a missing row is reported, not assumed done', () => {
  assert.equal(transferOutcome('approve', null).ok, false);
  assert.match(transferOutcome('approve', null).message, /مش موجود/);
});

test('a delete is done only when the row is gone', () => {
  assert.equal(transferOutcome('delete', null).ok, true);
  assert.equal(transferOutcome('delete', { status: 'draft' }).ok, false);
});
