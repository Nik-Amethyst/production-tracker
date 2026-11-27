/**
 * Sign-in throttle (OWASP A07, ADR-31): after MAX_FAILURES failed sign-ins for one username within
 * WINDOW_MS, that username is refused until the oldest failure leaves the window. In memory: the
 * app is one process (ADR-2); a restart clears it, which is acceptable for a throttle.
 *
 * Keyed by username, not IP: the app sits behind a proxy whose forwarded address a client can set.
 * The cost is that someone can lock a known username out for 15 minutes; an admin can still sign in
 * as another admin, and a production system would add per-IP limits at the proxy.
 */
export const MAX_FAILURES = 5;
export const WINDOW_MS = 15 * 60_000;

const g = globalThis as unknown as { __signInFailures?: Map<string, number[]> };
const failures = (g.__signInFailures ??= new Map<string, number[]>());

const recent = (key: string, now: number) => (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);

/** Whole minutes until this username may try again; 0 when it may try now. */
export function lockedFor(key: string, now: Date): number {
  const r = recent(key, now.getTime());
  if (r.length < MAX_FAILURES) return 0;
  return Math.max(1, Math.ceil((r[0] + WINDOW_MS - now.getTime()) / 60_000));
}

export function recordFailure(key: string, now: Date): void {
  failures.set(key, [...recent(key, now.getTime()), now.getTime()]);
}

export function clearFailures(key: string): void {
  failures.delete(key);
}

/** Tests only: forget every failure. */
export function resetThrottle(): void {
  failures.clear();
}
