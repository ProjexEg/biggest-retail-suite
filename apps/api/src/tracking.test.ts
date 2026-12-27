import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackingMiss } from './tracking';

test('an order that was not found is an answer, not a broken request', () => {
  const answer = trackingMiss('ORDER_NOT_FOUND');
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'ORDER_NOT_FOUND');
  assert.match(answer.message, /لم يتم العثور على طلب/);
});

test('a phone the form could not have sent says what is wrong with it', () => {
  assert.match(trackingMiss('INVALID_PHONE').message, /رقم الموبايل غير صحيح/);
});

test('a request missing its fields says what to type', () => {
  assert.match(trackingMiss('INVALID_TRACKING_REQUEST').message, /رقم الطلب ورقم الموبايل/);
});
