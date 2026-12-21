import test from 'node:test';
import assert from 'node:assert/strict';
import { canRenewGrant, renewReason } from './permission-renew';

/**
 * The defect this pins: an expired request sat in «طلباتي» with no button, and the person had to remember the
 * permission and retype the reason to ask again.
 */
test('a grant that ran out can be asked for again, one still open cannot', () => {
  assert.equal(canRenewGrant('expired'), true);
  assert.equal(canRenewGrant('used'), true);
  assert.equal(canRenewGrant('pending'), false);
  assert.equal(canRenewGrant('approved'), false);
  assert.equal(canRenewGrant('rejected'), false);
  assert.equal(canRenewGrant(null), false);
});

test('the renewal carries the original reason, and says enough on its own when it does not', () => {
  assert.equal(renewReason('محتاج أعدّل صنف على فاتورة'), 'تجديد: محتاج أعدّل صنف على فاتورة');
  assert.ok(renewReason('قصير').length >= 8);
  assert.ok(renewReason(null).length >= 8);
});
