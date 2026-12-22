import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isIsoDay, parseDay, toDisplay } from './dates';

// A cleared or half-typed date used to travel to the database and come back as a 500 over the report. The panels now
// ask isIsoDay first, so the shape it accepts is the whole guard: exactly the ISO day parseDay produces.
test('isIsoDay accepts only the ISO day the panels send', () => {
  assert.equal(isIsoDay('2026-12-22'), true);
  assert.equal(isIsoDay(parseDay('22/12/2026')), true);
  assert.equal(isIsoDay(''), false);
  assert.equal(isIsoDay('22/12/2026'), false);
  assert.equal(isIsoDay('2026-1-2'), false);
  assert.equal(isIsoDay('2026-12-22T00:00:00Z'), false);
  assert.equal(isIsoDay(null), false);
  assert.equal(isIsoDay(undefined), false);
  assert.equal(isIsoDay(20261222), false);
});

test('a typed day round-trips, and an impossible day is refused before any request', () => {
  assert.equal(parseDay('09/12/2026'), '2026-12-09');
  assert.equal(toDisplay('2026-12-09'), '09/12/2026');
  assert.equal(parseDay('31/02/2026'), null);
  assert.equal(parseDay(''), null);
  assert.equal(parseDay('abc'), null);
});
