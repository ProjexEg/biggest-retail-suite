import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionJustEnded, SESSION_ENDED_NOTICE } from './session-end';

test('a first visit is not a session that ended', () => {
  assert.equal(sessionJustEnded(false, null), false);
  assert.equal(sessionJustEnded(false, { user: undefined }), false);
});

test('a signed-in person losing the session is told so', () => {
  assert.equal(sessionJustEnded(true, null), true);
  assert.equal(sessionJustEnded(true, { user: undefined }), true);
});

test('a refreshed or replaced session is not an ended one', () => {
  assert.equal(sessionJustEnded(true, { user: { id: 'user-1' } }), false);
  assert.equal(sessionJustEnded(true, { user: { id: 'user-2' } }), false);
});

test('the notice says what happened and what survived', () => {
  assert.match(SESSION_ENDED_NOTICE, /انتهت جلسة الدخول/);
  assert.match(SESSION_ENDED_NOTICE, /اتحفظ/);
});
