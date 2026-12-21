// The overview's 45-second copy: per person, and thrown away by any write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { overviewKey, readOverviewCache, writeOverviewCache, bustOverviewCache } from './overview-cache';

test('a copy is handed back to the person who asked for it, and to nobody else', () => {
  bustOverviewCache();
  const mine = overviewKey('user-a', '2026-12-01', '2026-12-21', null);
  const theirs = overviewKey('user-b', '2026-12-01', '2026-12-21', null);
  writeOverviewCache(mine, { sales: { total_minor: 100 } });
  assert.deepEqual(readOverviewCache(mine), { sales: { total_minor: 100 } });
  assert.equal(readOverviewCache(theirs), null, 'another account never reads this copy');
  assert.equal(readOverviewCache(overviewKey('user-a', '2026-12-01', '2026-12-21', 'branch-1')), null, 'a different branch is a different question');
});

test('a write anywhere in the console throws every copy away', () => {
  bustOverviewCache();
  const key = overviewKey('user-a', '2026-12-01', '2026-12-21', null);
  writeOverviewCache(key, { sales: { total_minor: 100 } });
  bustOverviewCache();
  assert.equal(readOverviewCache(key), null, 'a figure may not outlive the return the person just saved');
});
