import { and, desc, eq, gte } from 'drizzle-orm';
import { resources, stockMovements, uoms } from './schema';
import { roundQty } from '@/shared/qty';
import type { Db, Tx } from '@/shared/db/client';
import { toView } from './service';
import type { ResourceView } from './domain/stock';

export type Movement = {
  id: number;
  type: 'RESERVE' | 'RELEASE' | 'CONSUME' | 'RESTOCK' | 'ADJUST';
  quantity: number;
  orderId: number | null;
  orderCode: string | null;
  stepId: number | null;
  actor: string | null;
  note: string | null;
  receiptId: number | null;
  receiptCode: string | null;
  lot: string | null;
  at: string;
};

const KIND_ORDER: Record<string, number> = { MATERIAL: 0, MACHINE: 1, LABOUR: 2 };

export function listResources(
  db: Db, opts: { kind?: ResourceView['kind']; includeArchived?: boolean } = {},
): ResourceView[] {
  return db.select({ r: resources, unit: uoms.code }).from(resources)
    .innerJoin(uoms, eq(resources.uomId, uoms.id)).all().map(toView)
    .filter((v) => (opts.includeArchived || v.active) && (!opts.kind || v.kind === opts.kind)).sort(
    (a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.name.localeCompare(b.name),
  );
}

export function getResourceByCode(db: Db, code: string): ResourceView | null {
  const r = db.select({ r: resources, unit: uoms.code }).from(resources)
    .innerJoin(uoms, eq(resources.uomId, uoms.id)).where(eq(resources.code, code)).get();
  return r ? toView(r) : null;
}

export function getResourceLedger(db: Db, resourceId: number, limit = 100): Movement[] {
  return db.select().from(stockMovements).where(eq(stockMovements.resourceId, resourceId))
    .orderBy(desc(stockMovements.at), desc(stockMovements.id)).limit(limit).all() as Movement[];
}

export function getLowStock(db: Db): ResourceView[] {
  return listResources(db).filter((r) => r.isLow);
}

function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Start of the consumption window: local midnight `days - 1` days before today, i.e. `days` local
 * calendar days including today. The one definition both consumption queries use.
 */
function windowStart(now: Date, days: number): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).toISOString();
}

export function getConsumptionByDay(
  db: Db, days: number, now: Date,
): { day: string; resourceId: number; quantity: number }[] {
  const cutoff = windowStart(now, days);
  const rows = db.select().from(stockMovements)
    .where(and(eq(stockMovements.type, 'CONSUME'), gte(stockMovements.at, cutoff))).all();
  const acc = new Map<string, { day: string; resourceId: number; quantity: number }>();
  for (const m of rows) {
    const day = localDay(new Date(m.at));
    const key = `${day}|${m.resourceId}`;
    const e = acc.get(key) ?? { day, resourceId: m.resourceId, quantity: 0 };
    e.quantity = roundQty(e.quantity + m.quantity);
    acc.set(key, e);
  }
  return [...acc.values()].sort((a, b) => a.day.localeCompare(b.day) || a.resourceId - b.resourceId);
}

/** CONSUME totals per resource: all time, and within the last 14 local calendar days (same window as getConsumptionByDay). */
export function getConsumptionTotals(
  db: Db, now: Date,
): { resourceId: number; total: number; last14Days: number }[] {
  const cutoff = windowStart(now, 14);
  const rows = db.select().from(stockMovements).where(eq(stockMovements.type, 'CONSUME')).all();
  const acc = new Map<number, { resourceId: number; total: number; last14Days: number }>();
  for (const m of rows) {
    const e = acc.get(m.resourceId) ?? { resourceId: m.resourceId, total: 0, last14Days: 0 };
    e.total = roundQty(e.total + m.quantity);
    if (m.at >= cutoff) e.last14Days = roundQty(e.last14Days + m.quantity);
    acc.set(m.resourceId, e);
  }
  return [...acc.values()].sort((a, b) => a.resourceId - b.resourceId);
}

/** Does any ledger row point at this production step (station id)? Used before deleting a station. */
export function hasMovementsForStep(db: Db | Tx, stepId: number): boolean {
  return !!db.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.stepId, stepId)).get();
}
