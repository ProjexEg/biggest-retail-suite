import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE_CACHE_KEY, PROFILE_CACHE_TTL_MS, readCachedProfile, saveCachedProfile, clearCachedProfile } from './session-cache';

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
    size: () => map.size,
  };
}

const profile = { id: 'p1', company_id: 'c1', branch_id: 'b1', role: 'branch', full_name: 'لا يُخزَّن' };

test('a saved profile comes back with the four fields the sidebar is filtered by', () => {
  const store = memoryStore();
  saveCachedProfile(profile, store, 1000);
  assert.deepEqual(readCachedProfile(store, 2000), { id: 'p1', company_id: 'c1', branch_id: 'b1', role: 'branch', full_name: 'لا يُخزَّن', savedAt: 1000 });
});

test('no token, email or credential is kept: the cache is not a session', () => {
  const store = memoryStore();
  saveCachedProfile({ ...profile, email: 'a@b.c', access_token: 'secret-token' }, store, 1000);
  const raw = store.getItem(PROFILE_CACHE_KEY) || '';
  assert.ok(!raw.includes('secret-token'));
  assert.ok(!raw.includes('a@b.c'));
  assert.ok(!raw.toLowerCase().includes('access_token'));
});

test('an entry older than the TTL is ignored, and a malformed one is ignored', () => {
  const store = memoryStore();
  saveCachedProfile(profile, store, 1000);
  assert.ok(readCachedProfile(store, 1000 + PROFILE_CACHE_TTL_MS + 1) === null);
  store.setItem(PROFILE_CACHE_KEY, '{not json');
  assert.equal(readCachedProfile(store, 1000), null);
  store.setItem(PROFILE_CACHE_KEY, JSON.stringify({ id: 'p1' }));
  assert.equal(readCachedProfile(store, 1000), null);
});

test('clearing leaves nothing to render from', () => {
  const store = memoryStore();
  saveCachedProfile(profile, store, 1000);
  clearCachedProfile(store);
  assert.equal(readCachedProfile(store, 1000), null);
  assert.equal(store.size(), 0);
});
