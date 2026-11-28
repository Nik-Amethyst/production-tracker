import { inArray } from 'drizzle-orm';
import { lotExpiries } from './schema';
import { isExpired } from '@/shared/dates';
import type { Db, Tx } from '@/shared/db/client';
import { heldLots, lotMovesOf } from './holds';
import { lotBalances, type LotBalance } from './domain/lots';

type Reader = Pick<Db, 'select'>;

/** Expiry dates of lots, per material (ADR-35). Lots without one are absent. */
export function lotExpiriesOf(tx: Tx | Reader, resourceIds?: number[]): Map<number, Map<string, string>> {
  const q = tx.select().from(lotExpiries);
  const rows = (resourceIds ? q.where(inArray(lotExpiries.resourceId, resourceIds.length ? resourceIds : [-1])) : q).all();
  const out = new Map<number, Map<string, string>>();
  for (const r of rows) out.set(r.resourceId, (out.get(r.resourceId) ?? new Map()).set(r.lot, r.expiresOn));
  return out;
}

/**
 * Use by expiry first (FEFO, ADR-35): lots with a date, earliest first, then lots without one,
 * oldest received first (ADR-26).
 */
export function fefo(balances: LotBalance[], expiries: Map<string, string> | undefined): LotBalance[] {
  const exp = (b: LotBalance) => expiries?.get(b.lot) ?? null;
  return [...balances].sort((a, b) => {
    const ea = exp(a);
    const eb = exp(b);
    if (ea !== eb) {
      if (ea === null) return 1;
      if (eb === null) return -1;
      return ea < eb ? -1 : 1;
    }
    return a.firstAt.localeCompare(b.firstAt) || a.lot.localeCompare(b.lot);
  });
}

/**
 * Stock that is on hand but not available, per material: `held` in lots on hold (ADR-27) and
 * `expired` in lots past their date that are not also held (ADR-35). Materials with neither are absent.
 */
export function blockedQuantities(tx: Tx | Reader, resourceIds: number[], now: Date): Map<number, { held: number; expired: number }> {
  const held = heldLots(tx, resourceIds);
  const expiries = lotExpiriesOf(tx, resourceIds);
  const out = new Map<number, { held: number; expired: number }>();
  for (const id of new Set([...held.keys(), ...expiries.keys()])) {
    const h = held.get(id) ?? new Set<string>();
    const e = expiries.get(id) ?? new Map<string, string>();
    let heldQ = 0;
    let expiredQ = 0;
    for (const b of lotBalances(lotMovesOf(tx, id))) {
      if (b.quantity <= 0) continue;
      if (h.has(b.lot)) heldQ += b.quantity;
      else if (isExpired(e.get(b.lot), now)) expiredQ += b.quantity;
    }
    if (heldQ > 0 || expiredQ > 0) out.set(id, { held: heldQ, expired: expiredQ });
  }
  return out;
}

/** The lots of one material steps may take from now, in the order they are taken. */
export function usableLots(tx: Tx | Reader, resourceId: number, now: Date): LotBalance[] {
  const held = heldLots(tx, [resourceId]).get(resourceId) ?? new Set<string>();
  const expiries = lotExpiriesOf(tx, [resourceId]).get(resourceId);
  const free = lotBalances(lotMovesOf(tx, resourceId))
    .filter((b) => !held.has(b.lot) && !isExpired(expiries?.get(b.lot), now));
  return fefo(free, expiries);
}
