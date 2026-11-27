import { roundQty } from './qty';

/**
 * Take `quantity` from buckets in the order given (callers pass oldest first). Returns what comes
 * out of each bucket and what the buckets could not cover. Pure, so the server (ADR-26) and the
 * Complete dialog's lot preview use the same rule.
 */
export function takeInOrder<T extends { quantity: number }>(
  buckets: readonly T[], quantity: number,
): { picks: { bucket: T; quantity: number }[]; short: number } {
  const picks: { bucket: T; quantity: number }[] = [];
  let left = roundQty(quantity);
  for (const b of buckets) {
    if (left <= 0) break;
    if (b.quantity <= 0) continue;
    const take = roundQty(Math.min(b.quantity, left));
    picks.push({ bucket: b, quantity: take });
    left = roundQty(left - take);
  }
  return { picks, short: Math.max(0, left) };
}
