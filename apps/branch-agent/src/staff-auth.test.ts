import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StaffIdentity } from './staff-auth.js';

const dir = mkdtempSync(join(tmpdir(), 'biggest-staff-auth-'));
process.env.BRANCH_DATA_DIR = dir;
const { db } = await import('./db.js');
const { rememberCredential, verifyCachedCredential, openSession, resolveStaff, closeSession, hashPassword, signInAllowed } = await import('./staff-auth.js');
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const staff: StaffIdentity = {
  userId: '11111111-1111-4111-8111-111111111111',
  email: 'staff@example.invalid',
  displayName: 'موظف الفرع',
  role: 'branch',
  branchId: '22222222-2222-4222-8222-222222222222',
  companyId: '33333333-3333-4333-8333-333333333333',
  permissions: ['sales.view'],
};
const password = 'test-fixture-password';

test('five wrong passwords lock that account for a minute, then the right one works again', () => {
  rememberCredential(staff, password);
  for (let i = 0; i < 5; i += 1) assert.equal(verifyCachedCredential(staff.email, 'wrong-' + i), null);
  assert.equal(verifyCachedCredential(staff.email, password), null, 'the right password must not open a locked account');
  // A minute passing: move the lock end into the past rather than waiting for it.
  db.prepare('update meta set value=? where key=?').run(JSON.stringify({ count: 0, until: 0 }), 'login_fail:' + staff.email.toLowerCase());
  assert.equal(verifyCachedCredential(staff.email, password)?.userId, staff.userId);
});

test('offline cache accepts the same password and rejects unknown credentials', () => {
  rememberCredential(staff, password);
  assert.equal(verifyCachedCredential(staff.email, password)?.userId, staff.userId);
  assert.equal(verifyCachedCredential(staff.email.toUpperCase(), password)?.branchId, staff.branchId);
  assert.equal(verifyCachedCredential(staff.email, 'incorrect'), null);
  assert.equal(verifyCachedCredential('nobody@example.invalid', password), null);
});

test('an offline session keeps staff scope and resolves only until it is closed', async () => {
  const { token } = openSession(staff);
  const session = await resolveStaff(token);
  assert.deepEqual(session?.staff, staff);
  assert.equal(session?.offline, true);
  assert.equal(await resolveStaff('not-a-session'), null);
  closeSession(token);
  assert.equal(await resolveStaff(token), null);
});

test('password hashes are reproducible for one salt and differ across salts', () => {
  const a = hashPassword(password, 'salt-a', 16384);
  assert.equal(a, hashPassword(password, 'salt-a', 16384));
  assert.notEqual(a, hashPassword(password, 'salt-b', 16384));
});

// The till belongs to one branch. A trial turns that rule off for a while; the switch never touches whether a person
// is still hired, and an unreadable switch counts as closed.
test('an account from another branch is turned away while the switch is closed', () => {
  assert.deepEqual(signInAllowed({ active: true, profileBranch: 'branch-b', deviceBranch: 'branch-a', allowAny: false }), { ok: false, error: 'WRONG_BRANCH' });
});

test('the same account is let in while the company has the switch open', () => {
  assert.deepEqual(signInAllowed({ active: true, profileBranch: 'branch-b', deviceBranch: 'branch-a', allowAny: true }), { ok: true });
});

test('the branch rule still passes this branch own account, switch or no switch', () => {
  assert.deepEqual(signInAllowed({ active: true, profileBranch: 'branch-a', deviceBranch: 'branch-a', allowAny: false }), { ok: true });
  assert.deepEqual(signInAllowed({ active: true, profileBranch: 'branch-a', deviceBranch: 'branch-a', allowAny: true }), { ok: true });
});

test('an inactive account is refused even with the switch open', () => {
  assert.deepEqual(signInAllowed({ active: false, profileBranch: 'branch-b', deviceBranch: 'branch-a', allowAny: true }), { ok: false, error: 'ACCOUNT_INACTIVE' });
});

test('a company-wide account with no branch is let in, as it always was', () => {
  assert.deepEqual(signInAllowed({ active: true, profileBranch: null, deviceBranch: 'branch-a', allowAny: false }), { ok: true });
});

test('a PC that is not set to a branch turns a branch account away instead of accepting anyone', () => {
  assert.deepEqual(signInAllowed({ active: true, profileBranch: 'branch-b', deviceBranch: '', allowAny: false }), { ok: false, error: 'BRANCH_NOT_SET' });
  // With the trial switch open the account is let in anyway: that is what the switch is for.
  assert.deepEqual(signInAllowed({ active: true, profileBranch: 'branch-b', deviceBranch: '', allowAny: true }), { ok: true });
});
