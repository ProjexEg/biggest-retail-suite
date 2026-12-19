import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refusalOutcomes, PERMANENT_REFUSALS } from './refusal.js';

/**
 * The rule the shift collision forced: a refusal that waiting cannot fix must leave the retry loop, and a refusal the
 * office can still fix must keep it. Both are the till's decision, so both are asserted here rather than trusted.
 */
test('the branch already having its shift open is permanent - the till stops retrying it', () => {
  const out = refusalOutcomes([{ eventId: 'e1', code: 'SHIFT_ALREADY_OPEN', reason: 'الفرع عنده وردية مفتوحة على جهاز تاني.' }]);
  assert.equal(out.get('e1')?.permanent, true);
  assert.match(out.get('e1')?.reason || '', /وردية/);
});

test('a refusal the office can fix keeps its retry', () => {
  const out = refusalOutcomes([
    { eventId: 'e2', code: 'CASHBOX_NOT_CONFIGURED', reason: 'الفرع ليس له خزينة مفعّلة.' },
    { eventId: 'e3', code: 'BRANCH_LOCATION_NOT_CONFIGURED', reason: 'موقع الفرع غير مضبوط.' },
  ]);
  assert.equal(out.get('e2')?.permanent, false);
  assert.equal(out.get('e3')?.permanent, false);
});

test('a code with a detail after it is judged by its first part', () => {
  const out = refusalOutcomes([{ eventId: 'e4', code: 'UNSUPPORTED_BRANCH_EVENT:sale.posted', reason: 'x' }]);
  assert.equal(out.get('e4')?.permanent, true);
});

test('an entry without an event id is ignored rather than filed under an empty key', () => {
  const out = refusalOutcomes([{ code: 'SHIFT_ALREADY_OPEN' }, null, { eventId: '  ', code: 'SHIFT_ALREADY_OPEN' }]);
  assert.equal(out.size, 0);
});

test('the permanent list stays a short, named list', () => {
  assert.ok(PERMANENT_REFUSALS.has('SHIFT_ALREADY_OPEN'));
  assert.ok(!PERMANENT_REFUSALS.has('NOT_APPLIED'));
});
