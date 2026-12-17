import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { bodyCapForRequest, bodyTooLarge, MAX_BODY_BYTES, MAX_IMAGE_BYTES } from './rate-limit';

const multipart = 'multipart/form-data; boundary=local-file';
const productImages = '/v1/admin/models/e8ca0932-81ed-400c-8b87-b9bf2fc4ccd6/images';

test('both image upload routes accept the maximum configurable 10 MiB file plus multipart overhead', () => {
  for (const route of [productImages, '/v1/admin/storefront/media']) {
    const cap = bodyCapForRequest('POST', route, multipart);
    assert.equal(bodyTooLarge('1923507', cap), false);
    assert.equal(bodyTooLarge(String(MAX_IMAGE_BYTES + 1024), cap), false);
    assert.equal(bodyTooLarge(String(MAX_IMAGE_BYTES + 65_537), cap), true);
  }
});

test('unrelated requests keep their 512 KiB cap', () => {
  assert.equal(bodyCapForRequest('POST', '/v1/admin/models', multipart), MAX_BODY_BYTES);
  assert.equal(bodyCapForRequest('PATCH', productImages, multipart), MAX_BODY_BYTES);
  assert.equal(bodyCapForRequest('POST', productImages, 'application/json'), MAX_BODY_BYTES);
  assert.equal(bodyTooLarge('1923507'), true);
});
