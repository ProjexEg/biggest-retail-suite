// The local screen's sign-in lockout.
//
// The count used to live in a Map beside the route, and nothing cleared it when a password was right: four mistypes
// followed by a correct sign-in left the counter at four, so the next single slip closed the door for a minute on
// someone who had already proved they knew the password.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lockout } from './lockout.js';

test('five wrong passwords close the door for a minute, then it opens again', () => {
  const lockout = new Lockout();
  const now = 1_000_000;
  for (let i = 0; i < 4; i++) { lockout.noteFailure('127.0.0.1', now); assert.equal(lockout.lockedFor('127.0.0.1', now), 0); }
  lockout.noteFailure('127.0.0.1', now);
  assert.equal(lockout.lockedFor('127.0.0.1', now), 60_000);
  assert.equal(lockout.lockedFor('127.0.0.1', now + 59_999), 1);
  assert.equal(lockout.lockedFor('127.0.0.1', now + 60_000), 0);
});

test('a correct password clears the failures before it', () => {
  const lockout = new Lockout();
  const now = 2_000_000;
  for (let i = 0; i < 4; i++) lockout.noteFailure('127.0.0.1', now);
  lockout.noteSuccess('127.0.0.1');
  // One more slip after a correct sign-in must not be the fifth.
  lockout.noteFailure('127.0.0.1', now);
  assert.equal(lockout.lockedFor('127.0.0.1', now), 0);
});

test('one address is locked out without touching another', () => {
  const lockout = new Lockout();
  const now = 3_000_000;
  for (let i = 0; i < 5; i++) lockout.noteFailure('10.0.0.5', now);
  assert.equal(lockout.lockedFor('10.0.0.5', now), 60_000);
  assert.equal(lockout.lockedFor('10.0.0.6', now), 0);
});
