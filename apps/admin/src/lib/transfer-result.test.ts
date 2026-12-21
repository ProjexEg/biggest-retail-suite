import test from 'node:test';
import assert from 'node:assert/strict';
import { transferOutcome, isTransferBusy, transferBusyMessage, callTransferWithRetry } from './transfer-result';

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

/**
 * The defect this pins: a transfer action that waited on another one answered HTTP 500, because the statement timeout
 * that cancelled it (57014) is not something PostgREST maps. The database names the case now, and the screen retries
 * once before it says anything.
 */
test('the busy code is recognised however the RPC hands it over', () => {
  assert.equal(isTransferBusy({ message: 'TRANSFER_BUSY' }), true);
  assert.equal(isTransferBusy({ details: 'TRANSFER_BUSY' }), true);
  assert.equal(isTransferBusy('TRANSFER_BUSY'), true);
  assert.equal(isTransferBusy({ message: 'INSUFFICIENT_STOCK' }), false);
  assert.equal(isTransferBusy(undefined), false);
  assert.equal(isTransferBusy({ message: 'the transfer is busy' }), false);
});

test('a busy transfer is explained in words, and names the action that did not happen', () => {
  const message = transferBusyMessage('approve');
  assert.match(message, /اعتماد التحويل/);
  assert.match(message, /مشغول/);
  assert.match(message, /جرّب تاني/);
  assert.doesNotMatch(message, /TRANSFER_BUSY/);
  assert.match(transferBusyMessage('dispatch'), /إرسال التحويل/);
});

test('a busy call is made a second time, and the second answer is the one reported', async () => {
  let calls = 0;
  const waits: number[] = [];
  const result = await callTransferWithRetry(
    async () => {
      calls += 1;
      return calls === 1 ? { error: { message: 'TRANSFER_BUSY' } } : { error: null };
    },
    async (ms) => { waits.push(ms); },
  );
  assert.equal(calls, 2);
  assert.deepEqual(result, { error: null });
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 0);
});

test('a call that was busy twice is reported busy, not retried for ever', async () => {
  let calls = 0;
  const result = await callTransferWithRetry(
    async () => { calls += 1; return { error: { message: 'TRANSFER_BUSY' } }; },
    async () => {},
  );
  assert.equal(calls, 2);
  assert.equal(isTransferBusy(result.error), true);
});

test('a refusal that is not about waiting is reported as it is, with no second call', async () => {
  let calls = 0;
  const result = await callTransferWithRetry(
    async () => { calls += 1; return { error: { message: 'INSUFFICIENT_STOCK' } }; },
    async () => {},
  );
  assert.equal(calls, 1);
  assert.deepEqual(result, { error: { message: 'INSUFFICIENT_STOCK' } });
});

test('a call that worked is not repeated', async () => {
  let calls = 0;
  await callTransferWithRetry(async () => { calls += 1; return { data: null }; }, async () => {});
  assert.equal(calls, 1);
});
