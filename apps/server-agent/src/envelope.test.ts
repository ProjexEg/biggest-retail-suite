// The backup envelope: what a restore is allowed to trust.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptEnvelope, decryptEnvelope } from './envelope.js';

const secret = 'a'.repeat(32);

test('a backup round-trips', () => {
  const plain = Buffer.from('بيانات الفرع: فاتورة 1250.00', 'utf8');
  const sealed = encryptEnvelope(secret, plain);
  assert.equal(sealed.subarray(0, 4).toString(), 'RSB2');
  assert.deepEqual(decryptEnvelope(secret, sealed), plain);
});

test('the wrong key and a flipped bit both fail loudly, never silently', () => {
  const sealed = encryptEnvelope(secret, Buffer.from('sales'));
  assert.throws(() => decryptEnvelope('b'.repeat(32), sealed));
  const damaged = Buffer.from(sealed);
  damaged[damaged.length - 1] ^= 0x01;
  assert.throws(() => decryptEnvelope(secret, damaged));
});

test('a short key is refused instead of making a weak backup', () => {
  assert.throws(() => encryptEnvelope('short', Buffer.from('x')), /at least 32/);
});
