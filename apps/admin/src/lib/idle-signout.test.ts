import test from 'node:test';
import assert from 'node:assert/strict';
import { idleExpired, startIdleSignout, IDLE_SIGNOUT_MS } from './idle-signout';

// A window and a document small enough to drive by hand: the watcher only needs listeners, an interval and a clock.
function fakeWindow() {
  const listeners: Record<string, Function[]> = {};
  let tick: (() => void) | null = null;
  const win = {
    addEventListener: (name: string, fn: Function) => { (listeners[name] ||= []).push(fn); },
    removeEventListener: (name: string, fn: Function) => { listeners[name] = (listeners[name] || []).filter(f => f !== fn); },
    setInterval: (fn: () => void) => { tick = fn; return 1; },
    clearInterval: () => { tick = null; },
  };
  return {
    win,
    fire: (name: string) => { for (const fn of listeners[name] || []) fn(); },
    tick: () => tick?.(),
    count: (name: string) => (listeners[name] || []).length,
  };
}

test('half an hour with no activity is the line, and one minute short of it is not', () => {
  const t0 = 1_000_000;
  assert.equal(idleExpired(t0, t0 + 29 * 60 * 1000), false);
  assert.equal(idleExpired(t0, t0 + IDLE_SIGNOUT_MS - 1), false);
  assert.equal(idleExpired(t0, t0 + IDLE_SIGNOUT_MS), true);
  assert.equal(idleExpired(t0, t0 + 31 * 60 * 1000), true);
  assert.equal(idleExpired(Number.NaN, t0), false);
});

test('a session nobody touches is signed out once, and the timer stops with it', () => {
  const f = fakeWindow();
  let clock = 0;
  let signOuts = 0;
  const watch = startIdleSignout({ signOut: () => { signOuts++; }, now: () => clock, win: f.win, doc: null });

  clock = 29 * 60 * 1000;
  f.tick();
  assert.equal(signOuts, 0, 'still inside the half hour');

  clock = 30 * 60 * 1000;
  f.tick();
  assert.equal(signOuts, 1, 'signed out at the half hour');

  clock = 90 * 60 * 1000;
  f.tick();
  assert.equal(signOuts, 1, 'never twice');
  assert.equal(f.count('pointerdown'), 0, 'listeners are gone with the session');
  watch.stop();
});

test('a hand on the screen starts the half hour again', () => {
  const f = fakeWindow();
  let clock = 0;
  let signOuts = 0;
  const watch = startIdleSignout({ signOut: () => { signOuts++; }, now: () => clock, win: f.win, doc: null });

  clock = 25 * 60 * 1000;
  f.fire('pointerdown');
  clock = 40 * 60 * 1000;
  f.tick();
  assert.equal(signOuts, 0, 'the click at minute 25 bought another half hour');

  clock = 55 * 60 * 1000;
  f.tick();
  assert.equal(signOuts, 1);
  watch.stop();
});

test('coming back to a hidden tab answers at once, not at the next tick', () => {
  const f = fakeWindow();
  let clock = 0;
  let signOuts = 0;
  const doc = {
    visibilityState: 'hidden' as string,
    addEventListener: (_n: string, fn: Function) => { (doc as any).onVisible = fn; },
    removeEventListener: () => {},
  };
  const watch = startIdleSignout({ signOut: () => { signOuts++; }, now: () => clock, win: f.win, doc });

  clock = 31 * 60 * 1000;
  assert.equal(signOuts, 0, 'a hidden tab is not asked anything');
  doc.visibilityState = 'visible';
  (doc as any).onVisible();
  assert.equal(signOuts, 1);
  watch.stop();
});

test('a stopped watch never signs anyone out', () => {
  const f = fakeWindow();
  let clock = 0;
  let signOuts = 0;
  const watch = startIdleSignout({ signOut: () => { signOuts++; }, now: () => clock, win: f.win, doc: null });
  watch.stop();
  clock = 60 * 60 * 1000;
  f.tick();
  assert.equal(signOuts, 0);
  assert.equal(f.count('keydown'), 0);
});
