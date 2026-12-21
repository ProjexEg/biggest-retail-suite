import test from 'node:test';
import assert from 'node:assert/strict';
import { customerProblem, customerPatch, customerNotStored } from './customer-edit';

/**
 * The defect this pins: a customer could be created and never corrected, and the row did not open at all.
 */
test('an edit needs a name and a real phone number, the same as a new customer', () => {
  assert.equal(customerProblem({ name: 'منى', phone: '01012345678', governorate: 'القاهرة' }), null);
  assert.match(String(customerProblem({ name: 'م', phone: '01012345678', governorate: '' })), /اسم/);
  assert.match(String(customerProblem({ name: 'منى', phone: '0101', governorate: '' })), /الهاتف/);
});

test('the written columns come from what was typed, with the phone normalised and an empty governorate as null', () => {
  assert.deepEqual(customerPatch({ name: ' منى أحمد ', phone: '01012345678', governorate: ' القاهرة ' }),
    { name: 'منى أحمد', phone_normalized: '+201012345678', phone_last4: '5678', governorate: 'القاهرة' });
  assert.equal(customerPatch({ name: 'منى', phone: '01012345678', governorate: '   ' }).governorate, null);
});

test('a row that came back different names the field, and a row that matches is a save', () => {
  const draft = { name: 'منى أحمد', phone: '01012345678', governorate: 'القاهرة' };
  const saved = { name: 'منى أحمد', phone_normalized: '+201012345678', governorate: 'القاهرة' };
  assert.equal(customerNotStored(saved, draft), null);
  assert.equal(customerNotStored({ ...saved, name: 'منى' }, draft), 'الاسم');
  assert.equal(customerNotStored({ ...saved, phone_normalized: '+201099999999' }, draft), 'الهاتف');
  assert.equal(customerNotStored({ ...saved, governorate: null }, draft), 'المحافظة');
  assert.equal(customerNotStored(null, draft), 'العميل');
});
