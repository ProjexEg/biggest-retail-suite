import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { friendlyDbError } from './errors';

// One map for every screen: the protocol text Supabase sends, the codes our own RPCs raise, and the fallback.
test('an expired session says so instead of showing protocol text', () => {
  assert.match(friendlyDbError('JWT expired'), /انتهت جلسة الدخول/);
  assert.match(friendlyDbError('permission denied for table sales'), /لا يسمح بهذا الإجراء/);
});

test('a dropped connection tells the operator to check the result before saving again', () => {
  const message = friendlyDbError('TypeError: Failed to fetch');
  assert.match(message, /تعذر الوصول إلى الخادم/);
  assert.match(message, /قبل إعادة الحفظ/);
});

test('a code the database raises is translated, not passed through', () => {
  assert.equal(friendlyDbError('INVALID_QUANTITY'), 'الكمية مش صح.');
  assert.match(friendlyDbError('BRANCH_STOCK_INCREASE_IS_A_TRANSFER'), /تزوّد رصيد فرع/);
});

test('a branch code that is empty after the server strips it explains the rule', () => {
  // create_company_branch upper-cases and drops everything but A-Z0-9_-, so an Arabic code arrives as a length error.
  const message = friendlyDbError('INVALID_BRANCH_DETAILS');
  assert.match(message, /كود الفرع/);
  assert.match(message, /2/);
});

test('a branch code already used inside the company is named as such', () => {
  const message = friendlyDbError('duplicate key value violates unique constraint "branches_company_id_code_key"');
  assert.match(message, /مستخدم لفرع تاني/);
});

test('an unrecognised failure still asks for a retry', () => {
  assert.match(friendlyDbError('SOMETHING_NEW'), /أعد المحاولة/);
  assert.match(friendlyDbError(''), /جرب تاني/);
});
