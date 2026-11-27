import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, assertStockReconciles } from '../helpers/db';
import { seedUoms } from '../helpers/fixtures';
import { resources, stockMovements } from '@/shared/db/schema';
import { runCommand } from '@/shared/db/command';
import { consumptionSeries } from '@/lib/consumption-series';
import { ok } from '@/shared/result';
import type { Db } from '@/shared/db/client';
import {
  consume, getConsumptionByDay, getConsumptionTotals, getResourceByCode, getResourceLedger, getLowStock,
  listResources, receive, release, reserve, type MovementRef, listLots, getLotUses, getOrderLots, lotsOf,
} from '@/modules/inventory';

let db: Db;
const ctx = { actor: 'alice', now: new Date('2026-03-10T10:00:00.000Z') };
const ref: MovementRef = { orderId: 1, orderCode: 'MO-1', stepId: 1, actor: 'alice', at: '2026-03-10T10:00:00.000Z' };
const P = 1;

beforeEach(() => {
  db = createTestDb();
  const u = seedUoms(db);
  db.insert(resources).values([
    { code: 'POWDER', name: 'Powder', kind: 'MATERIAL', uomId: u.kg, lowStockThreshold: 2 },
    { code: 'TECH', name: 'Technician', kind: 'LABOUR', uomId: u.h },
  ]).run();
});

/** Receive stock through the one inventory entry point, in its own transaction. */
function recv(resourceId: number, quantity: number, at = ctx.now.toISOString(), lot: string | null = null) {
  return runCommand(db, (tx) => receive(
    tx, [{ resourceId, quantity, lot }], { receiptId: 1, receiptCode: 'PR-0001', actor: ctx.actor, at },
  ));
}

const moves = () => db.select().from(stockMovements).all();
const powder = () => getResourceByCode(db, 'POWDER')!;

describe('receive', () => {
  it('adds stock and writes one RESTOCK movement', () => {
    expect(recv(P, 10).ok).toBe(true);
    expect(powder().onHand).toBe(10);
    expect(moves().map((m) => m.type)).toEqual(['RESTOCK']);
    assertStockReconciles(db);
  });
  it('rejects 0 and negative', () => {
    for (const q of [0, -5]) {
      const r = recv(P, q);
      expect(!r.ok && r.error.code).toBe('INVALID_INPUT');
      expect(!r.ok && r.error.field).toBe('quantity');
    }
    expect(moves()).toHaveLength(0);
  });
  it('rejects a quantity that rounds to 0, and anything over 1,000,000 (incl. Infinity)', () => {
    for (const q of [0.0004, 1_000_000.5, Infinity, NaN]) {
      const r = recv(P, q);
      expect(!r.ok && r.error.code, String(q)).toBe('INVALID_INPUT');
      expect(!r.ok && r.error.field).toBe('quantity');
    }
    const big = recv(P, 2_000_000);
    expect(!big.ok && big.error.message).toBe('Quantity must be 1,000,000 or less');
    expect(moves()).toHaveLength(0);
    expect(recv(P, 1_000_000).ok).toBe(true);
    expect(recv(P, 0.0005).ok).toBe(true);
    expect(moves().map((m) => m.quantity)).toEqual([1_000_000, 0.001]);
  });
  it('rejects a bad line and books nothing from the lines before it', () => {
    const r = runCommand(db, (tx) => receive(
      tx, [{ resourceId: P, quantity: 1 }, { resourceId: 2, quantity: 1 }],
      { receiptId: null, receiptCode: null, actor: null, at: ctx.now.toISOString() },
    ));
    expect(r.ok).toBe(false);
    expect(moves()).toHaveLength(0);
    expect(powder().onHand).toBe(0);
  });
  it('writes the receipt code and lot on the movement', () => {
    recv(P, 4, ctx.now.toISOString(), 'LOT-9');
    expect(moves()[0]).toMatchObject({ type: 'RESTOCK', receiptId: 1, receiptCode: 'PR-0001', lot: 'LOT-9', quantity: 4 });
    assertStockReconciles(db);
  });
  it('rejects non-material and unknown', () => {
    expect(recv(2, 1).ok).toBe(false);
    const r = recv(99, 1);
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
  });
});

describe('reserve / consume', () => {
  it('reserve then consume with overrun', () => {
    recv(P, 10);
    expect(runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 1.1 }], ref)).ok).toBe(true);
    expect(powder().reserved).toBe(1.1);
    const r = runCommand(db, (tx) =>
      consume(tx, [{ resourceId: P, quantity: 1.1 }], [{ resourceId: P, quantity: 1.3 }], ref));
    expect(r.ok).toBe(true);
    expect(powder().onHand).toBe(8.7);
    expect(powder().reserved).toBe(0);
    assertStockReconciles(db);
  });
  it('consume writes labour CONSUME without touching stock', () => {
    runCommand(db, (tx) => { consume(tx, [], [{ resourceId: 2, quantity: 3 }], ref); return ok(undefined); });
    expect(moves().map((m) => [m.type, m.quantity])).toEqual([['CONSUME', 3]]);
    expect(db.select().from(resources).where(eq(resources.id, 2)).get()!.onHand).toBe(0);
  });
  it('release returns reservation', () => {
    recv(P, 5);
    runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 2 }], ref));
    runCommand(db, (tx) => { release(tx, [{ resourceId: P, quantity: 2 }], ref); return ok(undefined); });
    expect(powder().reserved).toBe(0);
    assertStockReconciles(db);
  });
  it('does not drift on repeated 0.1 reservations', () => {
    recv(P, 0.3);
    for (let i = 0; i < 3; i++) {
      expect(runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 0.1 }], ref)).ok).toBe(true);
    }
    const r = runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 0.001 }], ref));
    expect(!r.ok && r.error.code).toBe('INSUFFICIENT_STOCK');
    for (let i = 0; i < 3; i++) {
      const c = runCommand(db, (tx) =>
        consume(tx, [{ resourceId: P, quantity: 0.1 }], [{ resourceId: P, quantity: 0.1 }], ref));
      expect(c.ok).toBe(true);
    }
    expect(powder().onHand).toBe(0);
    assertStockReconciles(db);
  });
  it('failing reserve leaves no movement', () => {
    const r = runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 1 }], ref));
    expect(r.ok).toBe(false);
    expect(moves()).toHaveLength(0);
  });
});

describe('contention and invariants', () => {
  const refB: MovementRef = { ...ref, orderId: 2, orderCode: 'MO-2' };
  const snapshot = () => ({ m: moves().length, p: powder() });

  it("another order's reservation caps the overrun", () => {
    recv(P, 5);
    expect(runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 3 }], ref)).ok).toBe(true);
    expect(runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 1.9 }], refB)).ok).toBe(true);
    const own = [{ resourceId: P, quantity: 1.9 }];

    const before = snapshot();
    const bad = runCommand(db, (tx) => consume(tx, own, [{ resourceId: P, quantity: 2.1 }], refB));
    expect(!bad.ok && bad.error.code).toBe('OVER_AVAILABLE');
    expect(snapshot()).toEqual(before);
    assertStockReconciles(db);

    const good = runCommand(db, (tx) => consume(tx, own, [{ resourceId: P, quantity: 2 }], refB));
    expect(good.ok).toBe(true);
    expect(powder().onHand).toBe(3);
    expect(powder().reserved).toBe(3);
    expect(powder().reserved).toBeLessThanOrEqual(powder().onHand);
    assertStockReconciles(db);
  });

  it('over-release throws and leaves no movement', () => {
    recv(P, 5);
    runCommand(db, (tx) => reserve(tx, [{ resourceId: P, quantity: 1 }], ref));
    const before = snapshot();
    expect(() => runCommand(db, (tx) => { release(tx, [{ resourceId: P, quantity: 1.5 }], ref); return ok(undefined); })).toThrow(/over-released/);
    expect(() => runCommand(db, (tx) => consume(tx, [{ resourceId: P, quantity: 1.5 }], [], ref))).toThrow(/over-released/);
    expect(snapshot()).toEqual(before);
    assertStockReconciles(db);
  });

  it('unknown id on release paths throws; on reserve/consume actual returns NOT_FOUND', () => {
    const bad = [{ resourceId: 99, quantity: 1 }];
    expect(() => runCommand(db, (tx) => { release(tx, bad, ref); return ok(undefined); })).toThrow(/unknown resource/);
    expect(() => runCommand(db, (tx) => consume(tx, bad, [], ref))).toThrow(/unknown resource/);
    const r1 = runCommand(db, (tx) => reserve(tx, bad, ref));
    const r2 = runCommand(db, (tx) => consume(tx, [], bad, ref));
    expect(!r1.ok && r1.error.code).toBe('NOT_FOUND');
    expect(!r2.ok && r2.error.code).toBe('NOT_FOUND');
    expect(moves()).toHaveLength(0);
  });
});

describe('queries', () => {
  it('lists, flags low stock, and shows ledger newest first', () => {
    recv(P, 1);
    recv(P, 0.5, '2026-03-11T10:00:00.000Z', 'L1');
    expect(listResources(db).map((r) => r.code)).toEqual(['POWDER', 'TECH']);
    expect(getLowStock(db).map((r) => r.code)).toEqual(['POWDER']);
    const l = getResourceLedger(db, P);
    expect(l.map((m) => m.quantity)).toEqual([0.5, 1]);
    expect(l[0].lot).toBe('L1');
    expect(l[0].receiptCode).toBe('PR-0001');
  });
  it('groups consumption by local day within window', () => {
    const now = new Date('2026-03-20T12:00:00');
    const at = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
    db.insert(stockMovements).values([
      { resourceId: P, type: 'CONSUME', quantity: 1, at: at(1) },
      { resourceId: P, type: 'CONSUME', quantity: 2, at: at(1) },
      { resourceId: P, type: 'CONSUME', quantity: 4, at: at(15) },
      { resourceId: P, type: 'RESTOCK', quantity: 9, at: at(1) },
    ]).run();
    const rows = getConsumptionByDay(db, 14, now);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ resourceId: P, quantity: 3 });
    expect(rows[0].day).toMatch(/^2026-03-19$/);
  });
  it('totals consumption to date and in the last 14 days, CONSUME only', () => {
    const now = new Date('2026-03-20T12:00:00');
    const at = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
    db.insert(stockMovements).values([
      { resourceId: P, type: 'CONSUME', quantity: 1.1, at: at(1) },
      { resourceId: P, type: 'CONSUME', quantity: 2.2, at: at(13) },
      { resourceId: P, type: 'CONSUME', quantity: 4, at: at(15) },
      { resourceId: P, type: 'RESTOCK', quantity: 9, at: at(1) },
      { resourceId: 2, type: 'CONSUME', quantity: 3, at: at(20) },
    ]).run();
    const rows = getConsumptionTotals(db, now).sort((a, b) => a.resourceId - b.resourceId);
    expect(rows).toEqual([
      { resourceId: P, total: 7.3, last14Days: 3.3 },
      { resourceId: 2, total: 3, last14Days: 0 },
    ]);
  });
  describe('14-day window is 14 local calendar days (Asia/Bangkok)', () => {
    const origTz = process.env.TZ;
    beforeEach(() => { process.env.TZ = 'Asia/Bangkok'; });
    afterEach(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

    it('excludes 23:59 on the 15th day back, includes 00:00 on the 14th, in both queries', () => {
      const now = new Date(2026, 10, 26, 9, 0); // 26 Nov local; window starts 13 Nov 00:00
      const local = (m: number, d: number, h: number, min: number) => new Date(2026, m, d, h, min).toISOString();
      db.insert(stockMovements).values([
        { resourceId: P, type: 'CONSUME', quantity: 4, at: local(10, 12, 23, 59) },
        { resourceId: P, type: 'CONSUME', quantity: 1, at: local(10, 13, 0, 0) },
        { resourceId: P, type: 'CONSUME', quantity: 2, at: local(10, 26, 8, 0) },
      ]).run();
      const rows = getConsumptionByDay(db, 14, now);
      expect(rows.map((r) => [r.day, r.quantity])).toEqual([['2026-11-13', 1], ['2026-11-26', 2]]);
      expect(getConsumptionTotals(db, now).find((t) => t.resourceId === P))
        .toMatchObject({ total: 7, last14Days: 3 });
    });

    it('chart series total equals getConsumptionTotals last14Days', () => {
      const now = new Date(2026, 10, 26, 0, 30);
      const at = (d: number, h: number) => new Date(2026, 10, d, h).toISOString();
      db.insert(stockMovements).values([
        { resourceId: P, type: 'CONSUME', quantity: 0.1, at: at(12, 23) },
        { resourceId: P, type: 'CONSUME', quantity: 0.2, at: at(13, 0) },
        { resourceId: P, type: 'CONSUME', quantity: 1.3, at: at(20, 14) },
        { resourceId: P, type: 'CONSUME', quantity: 0.4, at: at(26, 0) },
      ]).run();
      const series = consumptionSeries(getConsumptionByDay(db, 14, now), P, now, 14);
      const totals = getConsumptionTotals(db, now).find((t) => t.resourceId === P)!;
      expect(series.total).toBe(totals.last14Days);
      expect(series.total).toBe(1.9);
    });
  });
});

describe('lots (ADR-26)', () => {
  const day = (d: number) => `2026-03-0${d}T08:00:00.000Z`;
  const use = (q: number, r: MovementRef = ref) => runCommand(db, (tx) => {
    const res = reserve(tx, [{ resourceId: P, quantity: q }], r);
    return res.ok ? consume(tx, [{ resourceId: P, quantity: q }], [{ resourceId: P, quantity: q }], r) : res;
  });

  it('consumes the oldest lot first and splits across lots', () => {
    recv(P, 1, day(1), 'A');
    recv(P, 5, day(2), 'B');
    expect(use(1.5).ok).toBe(true);
    const c = moves().filter((m) => m.type === 'CONSUME').map((m) => [m.lot, m.quantity]);
    expect(c).toEqual([['A', 1], ['B', 0.5]]);
    assertStockReconciles(db);
  });

  it('books stock received without a lot as "" so it is not confused with older untracked rows', () => {
    recv(P, 2, day(1));
    use(1);
    expect(moves().find((m) => m.type === 'CONSUME')!.lot).toBe('');
    assertStockReconciles(db);
  });

  it('lists each lot with what is left, its receipt and the orders that used it', () => {
    recv(P, 1, day(1), 'A');
    recv(P, 5, day(2), 'B');
    use(1.5);
    use(1, { ...ref, orderId: 2, orderCode: 'MO-2' });
    const lots = listLots(db).map((l) => [l.lot, l.received, l.remaining, l.receiptCodes, l.orderCodes]);
    expect(lots).toEqual([['B', 5, 3.5, ['PR-0001'], ['MO-1', 'MO-2']], ['A', 1, 0, ['PR-0001'], ['MO-1']]]);
    expect(listLots(db, { lot: 'A' })).toHaveLength(1);
    expect(listLots(db, { lot: 'nope' })).toEqual([]);
  });

  it('traces forward from a lot to the orders and back from an order to its lots', () => {
    recv(P, 1, day(1), 'A');
    recv(P, 5, day(2), 'B');
    use(1.5);
    use(1, { ...ref, orderId: 2, orderCode: 'MO-2' });
    expect(getLotUses(db, 'A').map((u) => [u.orderCode, u.quantity])).toEqual([['MO-1', 1]]);
    expect(getLotUses(db, 'B').map((u) => [u.orderCode, u.quantity])).toEqual([['MO-1', 0.5], ['MO-2', 1]]);
    expect(getOrderLots(db, 1).map((u) => [u.resourceCode, u.lot, u.quantity])).toEqual([['POWDER', 'A', 1], ['POWDER', 'B', 0.5]]);
  });

  it('ignores machines and labour', () => {
    recv(P, 1, day(1), 'A');
    runCommand(db, (tx) => consume(tx, [], [{ resourceId: 2, quantity: 3 }], ref));
    expect(getOrderLots(db, 1)).toEqual([]);
    expect(listLots(db).map((l) => l.resourceCode)).toEqual(['POWDER']);
  });

  it('spreads consumption booked before lots were tracked oldest first', () => {
    recv(P, 1, day(1), 'A');
    recv(P, 5, day(2), 'B');
    db.insert(stockMovements).values({ resourceId: P, type: 'CONSUME', quantity: 2, at: day(3), orderId: 9, orderCode: 'MO-9' }).run();
    db.update(resources).set({ onHand: 4 }).where(eq(resources.id, P)).run();
    expect(lotsOf(db, P).map((l) => [l.lot, l.quantity])).toEqual([['A', 0], ['B', 4]]);
    assertStockReconciles(db);
    use(1);
    expect(moves().filter((m) => m.type === 'CONSUME').at(-1)).toMatchObject({ lot: 'B', quantity: 1 });
    expect(getOrderLots(db, 9).map((u) => u.lot)).toEqual([null]);
  });
});
