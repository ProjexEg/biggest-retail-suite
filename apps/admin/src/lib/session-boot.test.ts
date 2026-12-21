import test from 'node:test';
import assert from 'node:assert/strict';
import { startSessionCheck, SESSION_DEADLINE_MS } from './session-boot';

/**
 * The defect this pins: a cold start waited on the token refresh, and that call measured 12.9 seconds on production. The
 * screen must not be held behind the session, and a session that answers late must still be adopted.
 */
const slowCheck = (ms: number, session: any = { user: { id: 'u1' } }) =>
  () => new Promise((resolve) => setTimeout(() => resolve({ data: { session } }), ms));

test('the deadline is three seconds, not the length of a token refresh', () => {
  assert.equal(SESSION_DEADLINE_MS, 3000);
});

test('a session that does not answer inside the deadline is timed out, and the screen is told at the deadline', async () => {
  const started = Date.now();
  const { first } = startSessionCheck(slowCheck(400), 60);
  const answer = await first;
  const waited = Date.now() - started;
  assert.equal(answer.timedOut, true);
  assert.equal(answer.session, null);
  assert.ok(waited >= 55 && waited < 380, `waited ${waited}ms`);
});

test('the late answer still arrives on the settled promise, so it can be adopted', async () => {
  const { first, settled } = startSessionCheck(slowCheck(150), 40);
  assert.equal((await first).timedOut, true);
  const late = await settled;
  assert.equal(late.timedOut, false);
  assert.equal(late.session.user.id, 'u1');
});

test('an answer inside the deadline is used at once, with no second wait', async () => {
  const { first } = startSessionCheck(async () => ({ data: { session: { user: { id: 'u2' } } } }), 500);
  const answer = await first;
  assert.equal(answer.timedOut, false);
  assert.equal(answer.session.user.id, 'u2');
});

test('no session at all is an answer, not a timeout', async () => {
  const { first } = startSessionCheck(async () => ({ data: { session: null } }), 500);
  const answer = await first;
  assert.equal(answer.timedOut, false);
  assert.equal(answer.session, null);
});

test('a failing check reports its error instead of hanging the screen', async () => {
  const { first } = startSessionCheck(async () => { throw new Error('refresh failed'); }, 500);
  const answer = await first;
  assert.equal(answer.timedOut, false);
  assert.match(String((answer.error as Error).message), /refresh failed/);
});

test('an error handed back in the result is reported the same way as a thrown one', async () => {
  const { first } = startSessionCheck(async () => ({ error: { message: 'invalid_grant' } }), 500);
  const answer = await first;
  assert.equal(answer.timedOut, false);
  assert.match(String((answer.error as any).message), /invalid_grant/);
});
