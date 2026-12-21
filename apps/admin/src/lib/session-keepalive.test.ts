import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEPALIVE_INTERVAL_MS, REFRESH_MARGIN_MS, needsRefresh, startKeepalive, tokenExpiryMs } from './session-keepalive';

// A token shaped like the ones Supabase hands out: header.payload.signature, base64url, with `exp` in seconds.
function jwt(expSeconds: number) {
  const enc = (value: any) => Buffer.from(JSON.stringify(value)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${enc({ alg: 'HS256' })}.${enc({ sub: 'u1', exp: expSeconds })}.signature`;
}

test('the expiry of a token is read from the token, not guessed', () => {
  assert.equal(tokenExpiryMs(jwt(1_800_000_000)), 1_800_000_000_000);
  assert.equal(tokenExpiryMs('not-a-token'), null);
  assert.equal(tokenExpiryMs(''), null);
  assert.equal(tokenExpiryMs(undefined), null);
});

test('a token inside five minutes of expiring is refreshed; one outside is left alone', () => {
  const now = 1_800_000_000_000;
  assert.equal(needsRefresh(now + REFRESH_MARGIN_MS - 1, now), true);
  assert.equal(needsRefresh(now + REFRESH_MARGIN_MS + 1, now), false);
  assert.equal(needsRefresh(null, now), true);
});

test('the warm-up refreshes a nearly-expired token and leaves a fresh one alone', async () => {
  let refreshed = 0;
  let exp = Math.floor((Date.now() + 60 * 60 * 1000) / 1000);
  const keepalive = startKeepalive({
    getSession: async () => ({ data: { session: { access_token: jwt(exp) } } }),
    refresh: async () => { refreshed += 1; },
    setInterval: () => 1,
    clearInterval: () => {},
  });
  assert.equal(await keepalive.tick(), false, 'an hour of life left is not a reason to refresh');
  assert.equal(refreshed, 0);
  exp = Math.floor((Date.now() + 60 * 1000) / 1000);
  assert.equal(await keepalive.tick(), true, 'a minute of life left is');
  assert.equal(refreshed, 1);
  keepalive.stop();
});

test('no session, a hidden tab, or a failing refresh never throws', async () => {
  let refreshed = 0;
  const noSession = startKeepalive({ getSession: async () => ({ data: { session: null } }), refresh: async () => { refreshed += 1; }, setInterval: () => 1, clearInterval: () => {} });
  assert.equal(await noSession.tick(), false);
  noSession.stop();

  const hidden = startKeepalive({ getSession: async () => { throw new Error('should not be called'); }, refresh: async () => { refreshed += 1; }, isVisible: () => false, setInterval: () => 1, clearInterval: () => {} });
  assert.equal(await hidden.tick(), false);
  hidden.stop();

  const failing = startKeepalive({ getSession: async () => { throw new Error('offline'); }, refresh: async () => { refreshed += 1; }, setInterval: () => 1, clearInterval: () => {} });
  assert.equal(await failing.tick(), false);
  failing.stop();
  assert.equal(refreshed, 0);
});

test('the interval is short enough to renew before the margin runs out', () => {
  assert.ok(KEEPALIVE_INTERVAL_MS < REFRESH_MARGIN_MS);
});
