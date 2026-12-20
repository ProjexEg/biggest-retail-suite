import test from 'node:test';
import assert from 'node:assert/strict';
import { sameJson, sameText, changedFields, fieldList } from './row-verify';

/**
 * The defect this pins: three screens announced a save from the call returning. The settings screen said the
 * storefront was saved and published while the row still held the old value; a category edit said it was
 * updated while a field had been stored as something else. The row after the call is the only evidence.
 */

test('jsonb reorders keys and that is not a change', () => {
  assert.equal(sameJson({ name: 'شوب', items: [{ code: 'A', visible: true }] }, { items: [{ visible: true, code: 'A' }], name: 'شوب' }), true);
});

test('a value that came back different is a change', () => {
  assert.equal(sameJson({ name: 'شوب', accent: '#111111' }, { name: 'شوب', accent: '#222222' }), false);
});

test('a dropped key, an added key and a changed type are all changes', () => {
  assert.equal(sameJson({ a: 1, b: 2 }, { a: 1 }), false);
  assert.equal(sameJson({ a: 1 }, { a: 1, b: 2 }), false);
  assert.equal(sameJson({ sort: 100 }, { sort: '100' }), false);
  assert.equal(sameJson({ active: true }, { active: false }), false);
});

test('nested lists keep their order, because a list is a value and not a set', () => {
  assert.equal(sameJson({ sizes: ['S', 'M'] }, { sizes: ['M', 'S'] }), false);
  assert.equal(sameJson({ sizes: ['S', 'M'] }, { sizes: ['S', 'M'] }), true);
});

test('an empty text box and a stored null are the same "not filled in"', () => {
  assert.equal(sameText('', null), true);
  assert.equal(sameText(null, ''), true);
  assert.equal(sameText('01000000000', null), false);
  assert.equal(sameText(false, null), false);
});

test('a missing row means nothing was saved', () => {
  assert.deepEqual(changedFields({ name: 'x', active: true }, null), ['name', 'active']);
  assert.deepEqual(changedFields({ name: 'x', active: true }, undefined), ['name', 'active']);
});

test('the fields that came back different are the ones named', () => {
  assert.deepEqual(changedFields({ name: 'x', active: true, sort: 1 }, { name: 'x', active: false, sort: 1 }), ['active']);
  assert.deepEqual(changedFields({ name: 'x' }, { name: 'x' }), []);
});

test('a comparison can be told that a blank box equals a null column', () => {
  const expected = { name: 'فرع المعادي', address: '', phone: '' };
  const stored = { name: 'فرع المعادي', address: null, phone: null };
  assert.deepEqual(changedFields(expected, stored), ['address', 'phone']);
  assert.deepEqual(changedFields(expected, stored, sameText), []);
});

test('the names a person reads, not the columns the database uses', () => {
  assert.equal(fieldList(['sort_order', 'active'], { sort_order: 'الترتيب', active: 'الحالة' }), 'الترتيب، الحالة');
  assert.equal(fieldList(['name']), 'name');
});
