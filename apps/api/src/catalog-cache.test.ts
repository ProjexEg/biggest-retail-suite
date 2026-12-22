import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The catalogue is the shop's most requested page and the most expensive answer it has: six round trips before it can
// say anything. A short copy in the isolate is what keeps a busy minute from paying for it sixty times. This reads the
// route rather than restating it, so the guard covers the next edit too.
const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, 'index.ts'), 'utf8');
const lines = source.split('\n');
const start = lines.findIndex(line => line.includes("app.get('/v1/store/catalog'"));
const route = lines.slice(start, start + 12).join('\n');

test('the catalogue route answers from its short copy before it reads the database', () => {
  assert.ok(start > 0, 'the catalogue route is gone');
  const cacheRead = route.indexOf('catalogCache.get(cacheKey)');
  const companyRead = route.indexOf('resolveStoreCompany');
  assert.ok(cacheRead > -1, 'the route no longer reads the copy');
  assert.ok(cacheRead < companyRead, 'the copy must be read before the first database call');
});

test('the copy is short enough that an office edit shows in seconds', () => {
  const ttl = /CATALOG_CACHE_MS\s*=\s*([0-9_]+)/.exec(source);
  assert.ok(ttl, 'the copy has no time limit');
  const ms = Number(ttl![1].replace(/_/g, ''));
  assert.ok(ms > 0 && ms <= 20_000, `a copy held ${ms}ms is too old to show an edit the office just made`);
});

test('a copy is written only when the page was built, never for an error', () => {
  const setAt = source.indexOf('catalogCache.set(');
  assert.ok(setAt > -1, 'nothing ever fills the copy');
  const before = source.slice(Math.max(0, setAt - 1200), setAt);
  assert.ok(before.includes('CATALOG_UNAVAILABLE'), 'the copy must sit after the error paths, not before them');
});
