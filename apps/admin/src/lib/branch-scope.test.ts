import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchCustomerBase, fetchBranchCustomerIds, locationScopeFilter } from './branch-scope';

test('the branch customer filter keeps the company and the merged rows out and adds the branch customers', () => {
  assert.deepEqual(branchCustomerBase('company-1', ['c1', 'c2']), [
    ['company_id', 'eq', 'company-1'],
    ['merged_into', 'is', null],
    ['id', 'in', ['c1', 'c2']],
  ]);
});

test('a branch with no customers answers nothing, not everything', () => {
  const base = branchCustomerBase('company-1', []);
  assert.deepEqual(base[2], ['id', 'eq', '00000000-0000-0000-0000-000000000000']);
});

test('a transfer belongs to the branch that sends it or the one that receives it', () => {
  assert.equal(locationScopeFilter('loc-9'), 'from_location.eq.loc-9,to_location.eq.loc-9');
});

test('the branch customer list reads every page of the branch sales and keeps each customer once', async () => {
  const pages = [
    Array.from({ length: 1000 }, (_, i) => ({ customer_id: `c${i % 700}` })),
    [{ customer_id: 'c700' }, { customer_id: null }],
  ];
  const ranges: string[] = [];
  const db = {
    from: () => {
      const q: any = {
        select: () => q, eq: () => q, not: () => q, order: () => q,
        range: (from: number, to: number) => {
          ranges.push(`${from}-${to}`);
          return Promise.resolve({ data: pages[ranges.length - 1], error: null });
        },
      };
      return q;
    },
  };
  const ids = await fetchBranchCustomerIds(db, 'company-1', 'branch-1');
  assert.deepEqual(ranges, ['0-999', '1000-1999']);
  assert.equal(ids.length, 701);
  assert.equal(new Set(ids).size, 701);
});

test('a failed read is raised, never answered as «no customers»', async () => {
  const db = {
    from: () => {
      const q: any = { select: () => q, eq: () => q, not: () => q, order: () => q, range: () => Promise.resolve({ data: null, error: { message: 'denied' } }) };
      return q;
    },
  };
  await assert.rejects(() => fetchBranchCustomerIds(db, 'company-1', 'branch-1'), (error: any) => error.message === 'denied');
});
