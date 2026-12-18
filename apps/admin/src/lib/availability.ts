/**
 * The one definition of what the online store can actually sell.
 *
 * `inventory_balances.available_quantity` is on hand minus what live orders hold. The store subtracts the inventory
 * policy's safety stock on top of that, so a variant with one piece left reads 1 in the console and "sold out" in
 * the shop - two numbers for one shelf. Both sides now use this formula: `sellableOnline` in
 * `apps/api/src/index.ts` is the same function, and this file is the console's copy of it. Keep them identical; the
 * console shows the store's number next to the raw one so the difference is never a mystery again.
 */
export function sellableOnline(available: unknown, safety: unknown): number {
  return Math.max(0, Number(available || 0) - Math.max(0, Number(safety || 0)));
}

/** True when the shop shows a row as unavailable only because of the safety stock, not because the shelf is empty. */
export function heldBackBySafety(available: unknown, safety: unknown): boolean {
  return Number(available || 0) > 0 && sellableOnline(available, safety) <= 0;
}
