import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeStaff } from './staff-scope';

const rows = [
  { id: 'me', full_name: 'حساب فرع', role: 'branch', branch_id: 'b1' },
  { id: 'other-branch', full_name: 'زميل فرع تاني', role: 'branch', branch_id: 'b2' },
  { id: 'boss', full_name: 'سوبر أدمن', role: 'super_admin', branch_id: null },
];

test('a branch account sees itself in the staff list, not the company directory', () => {
  // Measured on 22 Dec: the console listed 24 people to a branch account while the profiles table answered that
  // same account with one row. The directory view is not the account's permission.
  assert.deepEqual(scopeStaff(rows, { id: 'me', role: 'branch' }).map((r) => r.id), ['me']);
});

test('an admin and the super admin still see everybody', () => {
  assert.equal(scopeStaff(rows, { id: 'boss', role: 'super_admin' }).length, 3);
  assert.equal(scopeStaff(rows, { id: 'adm', role: 'admin' }).length, 3);
});

test('a cached list cannot widen a branch account either', () => {
  // The reference lists are cached per person for a minute; a copy written before this rule still has to obey it.
  assert.equal(scopeStaff(rows, { id: 'me', role: 'branch' }).length, 1);
  assert.deepEqual(scopeStaff(null as any, { id: 'me', role: 'branch' }), []);
});
