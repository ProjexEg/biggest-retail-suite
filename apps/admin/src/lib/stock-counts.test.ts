import test from 'node:test';
import assert from 'node:assert/strict';
import { countLinesText, shelfVerdict } from './stock-counts';

/**
 * The defect this pins: every one of 57 counts showed «0 سطر · 0 تعديل» and «مطابق» while real differences had been
 * applied to the shelf. The lines were unreadable, not empty - so the screen must say so instead of agreeing with
 * itself. The three states are asserted separately: lines present, lines empty, lines missing entirely.
 */
test('a count whose lines arrived says how many, and how many moved', () => {
  const lines = [{ expected: 5, counted: 5, delta: 0 }, { expected: 3, counted: 1, delta: -2 }, { expected: 2, counted: 4, delta: 2 }];
  assert.equal(countLinesText(lines), '3 سطر · 2 تعديل');
});

test('a count with no lines is reported as unreadable, never as zero of nothing', () => {
  assert.equal(countLinesText([]), 'مش قادر أقرأ سطور الجرد');
  assert.equal(countLinesText(null), 'مش قادر أقرأ سطور الجرد');
  assert.equal(countLinesText(undefined), 'مش قادر أقرأ سطور الجرد');
});

test('the shelf verdict is unknown when the lines did not arrive, even if the row says zero', () => {
  const verdict = shelfVerdict([], 0, 0);
  assert.equal(verdict.tone, 'grey');
  assert.match(verdict.text, /مش معروف/);
  assert.notEqual(verdict.text, 'مطابق');
});

test('a count with readable lines and no stale line really is a match', () => {
  const verdict = shelfVerdict([{ expected: 5, counted: 5, delta: 0 }], 0, 0);
  assert.equal(verdict.tone, 'green');
  assert.equal(verdict.text, 'مطابق');
});

test('a count with a stale line names the count and the biggest difference', () => {
  const verdict = shelfVerdict([{ expected: 5, counted: 2, delta: -3 }], 2, 3);
  assert.equal(verdict.tone, 'amber');
  assert.equal(verdict.text, '2 سطر · فرق +3');
  assert.equal(shelfVerdict([{ delta: 1 }], 1, 4).text, '1 سطر · فرق +4');
});

test('a delta of zero is not an adjustment, and a numeric string still counts', () => {
  assert.equal(countLinesText([{ delta: '0' }, { delta: '-1' }]), '2 سطر · 1 تعديل');
});
