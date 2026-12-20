/**
 * The one-minute lockout on the local screen's sign-in.
 *
 * Five wrong passwords from the same address close the door for a minute. The count used to live in a Map beside the
 * route and nothing ever cleared it on the way in: a person who mistyped four times, then signed in correctly, was one
 * slip away from a lockout he had already proved he did not need. A correct password now clears the count.
 */
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

type Entry = { count: number; until: number };

export class Lockout {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly maxFailures = MAX_FAILURES, private readonly lockMs = LOCK_MS) {}

  /** When this key may try again, or 0 while it may try now. */
  lockedFor(key: string, now = Date.now()): number {
    const entry = this.entries.get(key);
    return entry && entry.until > now ? entry.until - now : 0;
  }

  /** One wrong password. The fifth closes the door and starts the count again behind it. */
  noteFailure(key: string, now = Date.now()): void {
    const entry = this.entries.get(key) || { count: 0, until: 0 };
    entry.count += 1;
    if (entry.count >= this.maxFailures) { entry.until = now + this.lockMs; entry.count = 0; }
    this.entries.set(key, entry);
  }

  /** A correct password: whatever was counted before it is no longer a reason to lock anyone out. */
  noteSuccess(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }
}
