import test from 'node:test';
import assert from 'node:assert/strict';
import { withSessionRetry } from './supabase-call';

/** The refresher a real client would run, counted so a test can say whether the session was touched at all. */
const client = () => {
  const state = { refreshed: 0 };
  return { state, db: { auth: { refreshSession: async () => { state.refreshed += 1; } } } };
};

test('a number that merely contains 401 is not a session that ended', async () => {
  const { state, db } = client();
  const result = await withSessionRetry(db, async () => ({ data: null, error: { message: 'quantity 401 is below the minimum' } }));
  assert.equal(state.refreshed, 0);
  assert.match(String(result.error.message), /401/);
});

test('an expired token is refreshed once and the call is repeated', async () => {
  const { state, db } = client();
  let calls = 0;
  const result = await withSessionRetry(db, async () => {
    calls += 1;
    return calls === 1 ? { data: null, error: { code: 'PGRST301', message: 'JWT expired' } } : { data: 'ok', error: null };
  });
  assert.equal(state.refreshed, 1);
  assert.equal(result.data, 'ok');
});

test('a status of 401 counts, whatever the message says', async () => {
  const { state, db } = client();
  await withSessionRetry(db, async () => ({ data: null, error: { status: 401, message: 'Unauthorized' } }));
  assert.equal(state.refreshed, 1);
});

test('a refusal that survives the refresh is reported as the session being gone', async () => {
  const { state, db } = client();
  const dispatched: string[] = [];
  (globalThis as any).window = { dispatchEvent: (event: any) => dispatched.push(event.type) };
  try {
    await withSessionRetry(db, async () => ({ data: null, error: { message: 'JWT expired' } }));
  } finally {
    delete (globalThis as any).window;
  }
  assert.equal(state.refreshed, 1);
  assert.equal(dispatched.length, 1);
});
