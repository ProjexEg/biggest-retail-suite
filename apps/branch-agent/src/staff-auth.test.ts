import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StaffIdentity } from './staff-auth.js';

const dir = mkdtempSync(join(tmpdir(), 'biggest-staff-auth-'));
process.env.BRANCH_DATA_DIR = dir;
const { db } = await import('./db.js');
const { rememberCredential, verifyCachedCredential, openSession, resolveStaff, closeSession, hashPassword } = await import('./staff-auth.js');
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
