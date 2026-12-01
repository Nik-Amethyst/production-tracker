import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { resources, stockMovements, uoms } from './schema';
import { roundQty } from '@/shared/qty';
import type { Db, Tx } from '@/shared/db/client';
import { toView } from './service';
import { lotBalances } from './domain/lots';
import { heldLots } from './holds';
import { blockedQuantities, fefo, lotExpiriesOf } from './expiry';
import { isExpired } from '@/shared/dates';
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

const KIND_ORDER: Record<string, number> = { MATERIAL: 0, MACHINE: 1 };

export function listResources(
  db: Db, opts: { kind?: ResourceView['kind']; includeArchived?: boolean } = {},
): ResourceView[] {
  const all = db.select({ r: resources, unit: uoms.code }).from(resources).innerJoin(uoms, eq(resources.uomId, uoms.id)).all();
  const blocked = blockedQuantities(db, all.map((x) => x.r.id), new Date());
  return all.map((row) => toView(row, blocked.get(row.r.id)))
    .filter((v) => (opts.includeArchived || v.active) && (!opts.kind || v.kind === opts.kind)).sort(
    (a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.name.localeCompare(b.name),
  );
}

export function getResourceByCode(db: Db, code: string): ResourceView | null {
  const r = db.select({ r: resources, unit: uoms.code }).from(resources)
    .innerJoin(uoms, eq(resources.uomId, uoms.id)).where(eq(resources.code, code)).get();
  return r ? toView(r, blockedQuantities(db, [r.r.id], new Date()).get(r.r.id)) : null;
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

/** One lot of one material: what came in, what is left, and where it came from and went. */
export type LotSummary = {
  resourceId: number; resourceCode: string; resourceName: string; unit: string;
  /** '' = received without a lot. */
  lot: string;
  received: number; remaining: number; firstAt: string;
  receiptCodes: string[]; orderCodes: string[];
  /** On hold now (ADR-27). */
  onHold: boolean;
  /** When the lot expires (ADR-35); null when it has no date. `expired`: past it now, so blocked. */
  expiresOn: string | null; expired: boolean;
};

/** Material taken from one lot by one order. `lot` null = booked before lots were tracked. */
export type LotUse = {
  orderId: number; orderCode: string; resourceId: number; resourceCode: string; resourceName: string; unit: string;
  lot: string | null; quantity: number; firstAt: string;
  /** The lot is on hold now (ADR-27). */
  onHold: boolean;
};

type MoveRow = typeof stockMovements.$inferSelect;

function materialMoves(db: Db): { rows: MoveRow[]; names: Map<number, { code: string; name: string; unit: string }> } {
  const mats = db.select({ id: resources.id, code: resources.code, name: resources.name, unit: uoms.code })
    .from(resources).innerJoin(uoms, eq(resources.uomId, uoms.id)).where(inArray(resources.kind, ['MATERIAL', 'PRODUCT'])).all();
  const names = new Map(mats.map((m) => [m.id, m]));
  const rows = mats.length === 0 ? [] : db.select().from(stockMovements)
    .where(inArray(stockMovements.resourceId, mats.map((m) => m.id))).all()
    .filter((m) => m.type !== 'RESERVE' && m.type !== 'RELEASE');
  return { rows, names };
}

/**
 * Every lot of every material: received, left, expiry, the receipts that brought it in and the
 * orders that used it (forward trace, ADR-26). Sorted by expiry first (ADR-35): lots with a date,
 * earliest first, then the rest newest first. With `lot`, only lots with that exact name.
 */
export function listLots(db: Db, opts: { lot?: string } = {}, now = new Date()): LotSummary[] {
  const { rows, names } = materialMoves(db);
  const held = heldLots(db);
  const expiries = lotExpiriesOf(db);
  const out: LotSummary[] = [];
  for (const [id, r] of names) {
    const own = rows.filter((m) => m.resourceId === id);
    for (const b of lotBalances(own)) {
      if (opts.lot !== undefined && b.lot !== opts.lot) continue;
      const of = (type: string) => own.filter((m) => m.type === type && (m.lot ?? '') === b.lot && (type !== 'CONSUME' || m.lot !== null));
      out.push({
        resourceId: id, resourceCode: r.code, resourceName: r.name, unit: r.unit, lot: b.lot,
        received: b.received, remaining: b.quantity, firstAt: b.firstAt,
        receiptCodes: [...new Set(of('RESTOCK').map((m) => m.receiptCode).filter((c): c is string => !!c))],
        orderCodes: [...new Set(of('CONSUME').map((m) => m.orderCode).filter((c): c is string => !!c))].sort(),
        onHold: held.get(id)?.has(b.lot) ?? false,
        expiresOn: expiries.get(id)?.get(b.lot) ?? null,
        expired: isExpired(expiries.get(id)?.get(b.lot), now),
      });
    }
  }
  return out.sort((a, b) => {
    if (a.expiresOn !== b.expiresOn) {
      if (a.expiresOn === null) return 1;
      if (b.expiresOn === null) return -1;
      return a.expiresOn < b.expiresOn ? -1 : 1;
    }
    return b.firstAt.localeCompare(a.firstAt) || a.resourceName.localeCompare(b.resourceName) || a.lot.localeCompare(b.lot);
  });
}

function toUses(
  rows: MoveRow[], names: Map<number, { code: string; name: string; unit: string }>, held: Map<number, Set<string>>,
): LotUse[] {
  const acc = new Map<string, LotUse>();
  for (const m of rows) {
    if (m.type !== 'CONSUME' || m.orderId === null) continue;
    const r = names.get(m.resourceId);
    if (!r) continue;
    const key = `${m.orderId}|${m.resourceId}|${m.lot ?? '\u0000'}`;
    const e = acc.get(key) ?? {
      orderId: m.orderId, orderCode: m.orderCode ?? String(m.orderId), resourceId: m.resourceId,
      resourceCode: r.code, resourceName: r.name, unit: r.unit, lot: m.lot, quantity: 0, firstAt: m.at,
      onHold: m.lot !== null && (held.get(m.resourceId)?.has(m.lot) ?? false),
    };
    e.quantity = roundQty(e.quantity + m.quantity);
    if (m.at < e.firstAt) e.firstAt = m.at;
    acc.set(key, e);
  }
  return [...acc.values()];
}

/** The material lots one order used (backward trace, ADR-26), by material then lot. */
export function getOrderLots(db: Db, orderId: number): LotUse[] {
  const { rows, names } = materialMoves(db);
  return toUses(rows.filter((m) => m.orderId === orderId), names, heldLots(db))
    .sort((a, b) => a.resourceName.localeCompare(b.resourceName) || (a.lot ?? '').localeCompare(b.lot ?? ''));
}

/** Every order that used a lot with this exact name ('' = stock received without a lot), oldest first. */
export function getLotUses(db: Db, lot: string): LotUse[] {
  const { rows, names } = materialMoves(db);
  return toUses(rows.filter((m) => m.type === 'CONSUME' && m.lot === lot), names, heldLots(db))
    .sort((a, b) => a.firstAt.localeCompare(b.firstAt) || a.orderCode.localeCompare(b.orderCode));
}

/** A lot that steps can take from now: not on hold, not expired, with stock left. */
export type FreeLot = { lot: string; quantity: number; expiresOn: string | null };

/**
 * Per material, the lots steps can take from now, in the order consumption uses them: earliest
 * expiry first, then oldest (ADR-26, ADR-35), without held (ADR-27) or expired lots. Feeds the
 * Complete dialog's lot preview.
 */
export function getFreeLots(db: Db, now = new Date()): Map<number, FreeLot[]> {
  const { rows, names } = materialMoves(db);
  const held = heldLots(db);
  const expiries = lotExpiriesOf(db);
  const out = new Map<number, FreeLot[]>();
  for (const id of names.keys()) {
    const h = held.get(id);
    const e = expiries.get(id);
    const free = lotBalances(rows.filter((m) => m.resourceId === id))
      .filter((b) => b.quantity > 0 && !h?.has(b.lot) && !isExpired(e?.get(b.lot), now));
    out.set(id, fefo(free, e).map((b) => ({ lot: b.lot, quantity: b.quantity, expiresOn: e?.get(b.lot) ?? null })));
  }
  return out;
}
