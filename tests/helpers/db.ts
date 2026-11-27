import { expect } from 'vitest';
import { roundQty } from '@/shared/qty';
import { openDb, runMigrations, type Db } from '@/shared/db/client';
import { resources, stockMovements } from '@/shared/db/schema';
import { lotBalances } from '@/modules/inventory/domain/lots';

export function createTestDb(): Db {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

/** Invariant: on_hand/reserved of every MATERIAL resource reconcile with its movement ledger. */
export function assertStockReconciles(db: Db): void {
  const all = db.select().from(resources).all();
  const moves = db.select().from(stockMovements).all();
  for (const r of all) {
    if (r.kind !== 'MATERIAL') continue;
    const sum = (t: string) =>
      moves.filter((m) => m.resourceId === r.id && m.type === t).reduce((a, m) => a + m.quantity, 0);
    expect(r.onHand, `${r.code} onHand`).toBe(
      roundQty(sum('RESTOCK') + sum('ADJUST') - sum('CONSUME')),
    );
    expect(r.reserved, `${r.code} reserved`).toBe(roundQty(sum('RESERVE') - sum('RELEASE')));
    expect(r.reserved).toBeGreaterThanOrEqual(0);
    expect(r.reserved).toBeLessThanOrEqual(r.onHand);
    // Lots (ADR-26): what is left of each lot adds up to on hand, and no lot goes below zero.
    const lots = lotBalances(moves.filter((m) => m.resourceId === r.id));
    expect(roundQty(lots.reduce((a, l) => a + l.quantity, 0)), `${r.code} lots`).toBe(r.onHand);
    for (const l of lots) expect(l.quantity, `${r.code} lot ${l.lot}`).toBeGreaterThanOrEqual(0);
  }
}
