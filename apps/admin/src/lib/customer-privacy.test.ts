import test from 'node:test';
import assert from 'node:assert/strict';
import { seesCustomerPhone, maskCustomerPhone, customerPhoneFor } from './customer-privacy';

/**
 * The defect this pins: the warehouse role opened an order and read the customer's full phone number, and the row's
 * WhatsApp link carried it too. A parcel needs the last four digits, not the number.
 */
test('the warehouse does not read the number, and the people who call customers do', () => {
  assert.equal(seesCustomerPhone('stock_keeper'), false);
  for (const role of ['super_admin', 'admin', 'online_manager', 'accountant', 'branch', 'branch_manager', 'cashier']) {
    assert.equal(seesCustomerPhone(role), true, role);
  }
  assert.equal(seesCustomerPhone(undefined), false);
  assert.equal(seesCustomerPhone(''), false);
});

test('a masked number keeps the last four digits and nothing else', () => {
  assert.equal(maskCustomerPhone('01012345678'), '•••• 5678');
  assert.equal(maskCustomerPhone('+20 101 234 5678'), '•••• 5678');
  assert.equal(maskCustomerPhone(''), '—');
  assert.equal(maskCustomerPhone(null), '—');
});

test('the same number is read in full by an admin and masked for the warehouse', () => {
  assert.equal(customerPhoneFor('admin', '01012345678'), '01012345678');
  assert.equal(customerPhoneFor('stock_keeper', '01012345678'), '•••• 5678');
  assert.equal(customerPhoneFor('stock_keeper', ''), '—');
});
