import { describe, it, expect } from 'vitest';
import { branchCustomerBase, fetchBranchCustomerIds, locationScopeFilter } from './branch-scope';

describe('branchCustomerBase', () => {
  it('keeps the company and the merged rows out, and adds the branch customers as an in-list', () => {
    const base = branchCustomerBase('company-1', ['c1', 'c2']);
    expect(base).toEqual([
      ['company_id', 'eq', 'company-1'],
      ['merged_into', 'is', null],
      ['id', 'in', ['c1', 'c2']],
    ]);
  });

  it('answers nothing, not everything, when the branch has no customers', () => {
    const base = branchCustomerBase('company-1', []);
    expect(base[2]).toEqual(['id', 'eq', '00000000-0000-0000-0000-000000000000']);
  });
});

describe('locationScopeFilter', () => {
  it('matches a transfer that leaves the branch or arrives at it', () => {
    expect(locationScopeFilter('loc-9')).toBe('from_location.eq.loc-9,to_location.eq.loc-9');
  });
});

describe('fetchBranchCustomerIds', () => {
  it('reads every page of the branch sales and keeps each customer once', async () => {
    const pages = [
      Array.from({ length: 1000 }, (_, i) => ({ customer_id: `c${i % 700}` })),
      [{ customer_id: 'c700' }, { customer_id: null }],
    ];
    const ranges: string[] = [];
    const db = {
      from: () => {
        const q: any = {
          select: () => q, eq: () => q, not: () => q, order: () => q,
          range: (from: number, to: number) => { ranges.push(`${from}-${to}`); return Promise.resolve({ data: pages[ranges.length - 1], error: null }); },
        };
        return q;
      },
    };
    const ids = await fetchBranchCustomerIds(db, 'company-1', 'branch-1');
    expect(ranges).toEqual(['0-999', '1000-1999']);
    expect(ids.length).toBe(701);
    expect(new Set(ids).size).toBe(701);
  });

  it('raises the read failure instead of answering «no customers»', async () => {
    const db = {
      from: () => {
        const q: any = { select: () => q, eq: () => q, not: () => q, order: () => q, range: () => Promise.resolve({ data: null, error: { message: 'denied' } }) };
        return q;
      },
    };
    await expect(fetchBranchCustomerIds(db, 'company-1', 'branch-1')).rejects.toEqual({ message: 'denied' });
  });
});
