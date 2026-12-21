import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { batches, STOCK_ID_BATCH } from './stock-batch';

test('a list of ids is split into batches the request line can carry', () => {
  const ids = Array.from({ length: 1260 }, (_, i) => `id-${i}`);
  const split = batches(ids);
  assert.equal(split.length, Math.ceil(1260 / STOCK_ID_BATCH));
  assert.ok(split.every(batch => batch.length <= STOCK_ID_BATCH));
  assert.deepEqual(split.flat(), ids);
});

test('a short list stays one batch, and an empty list asks for nothing', () => {
  assert.deepEqual(batches(['a', 'b']), [['a', 'b']]);
  assert.deepEqual(batches([]), []);
});

test('the batch is small enough that 60 models fit in a URL', () => {
  // A uuid plus its separator is 37 characters; the whole query string has to stay well under the 8 KB the edge accepts.
  assert.ok(STOCK_ID_BATCH * 37 < 6000);
});
