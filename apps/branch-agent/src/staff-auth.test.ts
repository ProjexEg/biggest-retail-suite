import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.BRANCH_DATA_DIR = process.env.BRANCH_DATA_DIR || '/tmp/branch-agent-test-data';
import { rememberCredential, verifyCachedCredential, openSession, resolveSession, closeSession, hashPassword } from './staff-auth.js';

const staff = { userId: '11111111-1111-4111-8111-111111111111', email: 'qa.manager.alex@biggest-qa.test', displayName: 'اختبار — فرع الإسكندرية', role: 'branch_manager', branchId: 'd2000000-0000-4000-8000-000000000002' };

test('the cached credential verifies the same password with no internet', () => {
  rememberCredential(staff, 'Correct#Horse9');
  assert.equal(verifyCachedCredential(staff.email, 'Correct#Horse9')?.userId, staff.userId);
  assert.equal(verifyCachedCredential(staff.email.toUpperCase(), 'Correct#Horse9')?.role, 'branch_manager');
  assert.equal(verifyCachedCredential(staff.email, 'wrong-password'), null);
  assert.equal(verifyCachedCredential('nobody@biggest-qa.test', 'Correct#Horse9'), null);
});

test('a session resolves until it is closed', () => {
  rememberCredential(staff, 'Correct#Horse9');
  const { token } = openSession(staff);
  assert.equal(resolveSession(token)?.staff.userId, staff.userId);
  assert.equal(resolveSession('not-a-session'), null);
  closeSession(token);
  assert.equal(resolveSession(token), null);
});

test('password hashing is salted', () => {
  const a = hashPassword('same-password', 'salt-a', 16384);
  const b = hashPassword('same-password', 'salt-b', 16384);
  assert.notEqual(a, b);
});
