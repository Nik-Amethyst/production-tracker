import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '@/shared/db/client';
import { orderEvents, orders, stockMovements } from '@/shared/db/schema';
import { assertStockReconciles, createTestDb } from '../helpers/db';
import { bootstrap, getSeededAt, isEmpty, seedDemo } from '@/seed/seed';
import { createOrder, getBoard, getKpis, getOrderProgress, listOrders } from '@/modules/production';
import { eventsOfType, timeline } from '@/modules/traceability';
import { getResourceByCode, getLowStock } from '@/modules/inventory';

const origTz = process.env.TZ;
process.env.TZ = 'Asia/Bangkok';
afterAll(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

const now = new Date('2026-11-25T08:00:00.000Z'); // 15:00 Bangkok

describe('seedDemo end state', () => {
  let db: Db;
  beforeAll(() => {
    db = createTestDb();
    seedDemo(db, now);
  });

  it('creates 15 orders: 2 completed, 1 cancelled, 12 active', () => {
    const all = listOrders(db, {}, now);
    expect(all).toHaveLength(15);
    expect(getKpis(db, now)).toMatchObject({ active: 12, completed: 2, cancelled: 1 });
  });

  it('has exactly one reworked order, failed QC back to printing with the porosity reason', () => {
    const reworked = listOrders(db, {}, now).filter((o) => o.reworkCount > 0);
    expect(reworked).toHaveLength(1);
    expect(reworked[0].reworkCount).toBe(1);
    const [fail] = eventsOfType(db, reworked[0].id, 'INSPECTION_FAILED');
    expect(fail.payload).toMatchObject({ reason: 'Porosity found in CT scan' });
    const [sent] = eventsOfType(db, reworked[0].id, 'REWORK_SENT');
    expect(sent.payload).toMatchObject({ toStepName: '3D Printing (SLM)' });
    const print = getOrderProgress(db, reworked[0].id).find((p) => p.step.code === 'PRINT')!;
    expect(print.visits).toBe(2);
  });

  it('cancels one order while in progress, releasing its reservation', () => {
    const [c] = listOrders(db, { status: 'CANCELLED' }, now);
    const [ev] = eventsOfType(db, c.id, 'CANCELLED');
    expect((ev.payload as { reason: string }).reason).not.toBe('');
    expect((ev.payload as { releasedReservation: unknown[] }).releasedReservation.length).toBeGreaterThan(0);
    const releases = db.select().from(stockMovements).all()
      .filter((m) => m.orderId === c.id && m.type === 'RELEASE');
    expect(releases.length).toBeGreaterThan(0);
  });

  it('fills 3D Printing to 2/2 with at least one waiting', () => {
    const print = getBoard(db, now).find((c) => c.step.code === 'PRINT')!;
    expect(print.inProgress).toHaveLength(2);
    expect(print.atCapacity).toBe(true);
    expect(print.waiting.length).toBeGreaterThanOrEqual(1);
  });

  it('has waiting and in-progress orders outside printing', () => {
    const others = getBoard(db, now).filter((c) => c.step.code !== 'PRINT');
    expect(others.some((c) => c.waiting.length > 0)).toBe(true);
    expect(others.some((c) => c.inProgress.length > 0)).toBe(true);
  });

  it('has at least one late and one at-risk active order', () => {
    const k = getKpis(db, now);
    expect(k.late).toBeGreaterThanOrEqual(1);
    expect(k.atRisk).toBeGreaterThanOrEqual(1);
  });

  it('shows argon gas as low stock', () => {
    const argon = getResourceByCode(db, 'ARGON')!;
    expect(argon.available).toBeLessThan(20);
    expect(argon.isLow).toBe(true);
    expect(getLowStock(db).map((r) => r.code)).toContain('ARGON');
  });

  it('has at least two urgent orders', () => {
    expect(listOrders(db, { priority: 'URGENT' }, now).length).toBeGreaterThanOrEqual(2);
  });

  it('gives the next created order code ORD-0016', () => {
    const r = createOrder(db, {
      product: 'Test', caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-31',
    }, { actor: 'Tester', now });
    expect(r.ok && r.value.code).toBe('ORD-0016');
  });

  it('reconciles stock with the ledger', () => {
    assertStockReconciles(db);
  });

  it('records seeded_at and back-dates every event chronologically within 12 days', () => {
    expect(getSeededAt(db)).toBe(now.toISOString());
    const from = new Date(now.getTime() - 12 * 86_400_000).toISOString();
    const events = db.select().from(orderEvents).all();
    const moves = db.select().from(stockMovements).all();
    for (const e of [...events, ...moves]) {
      expect(e.at >= from && e.at <= now.toISOString(), e.at).toBe(true);
    }
    for (const o of db.select().from(orders).all()) {
      const ats = timeline(db, o.id).map((e) => e.at);
      expect(ats).toEqual([...ats].sort());
    }
  });

  it('records planned-vs-actual variance and named actors', () => {
    const done = db.select().from(orderEvents).all().filter((e) => e.type === 'COMPLETED_STEP');
    const lines = done.flatMap((e) => (e.payload as { lines: { planned: number; actual: number }[] }).lines);
    expect(lines.some((l) => l.actual !== l.planned)).toBe(true);
    const actors = new Set(db.select().from(orderEvents).all().map((e) => e.actor));
    expect(actors.has(null)).toBe(false);
    expect(actors.size).toBeGreaterThanOrEqual(3);
  });
});

describe('seedDemo idempotence and bootstrap', () => {
  let db: Db;
  beforeEach(() => { db = createTestDb(); });

  const counts = (d: Db) => ({
    orders: d.select().from(orders).all().length,
    events: d.select().from(orderEvents).all().length,
    moves: d.select().from(stockMovements).all().length,
  });

  it('is deterministic and does not duplicate when run twice', () => {
    seedDemo(db, now);
    const first = counts(db);
    const firstOrders = listOrders(db, {}, now).map((o) => [o.code, o.status, o.stepId, o.stage]);
    seedDemo(db, now);
    expect(counts(db)).toEqual(first);
    expect(listOrders(db, {}, now).map((o) => [o.code, o.status, o.stepId, o.stage])).toEqual(firstOrders);
    assertStockReconciles(db);
  });

  it('isEmpty is true before seeding and false after', () => {
    expect(isEmpty(db)).toBe(true);
    expect(getSeededAt(db)).toBeNull();
    seedDemo(db, now);
    expect(isEmpty(db)).toBe(false);
  });

  it("bootstrap 'if-empty' migrates and seeds a fresh db, then leaves it alone", () => {
    const fresh = openDb(':memory:');
    bootstrap(fresh, 'if-empty', now);
    expect(getSeededAt(fresh)).toBe(now.toISOString());
    const later = new Date(now.getTime() + 3_600_000);
    bootstrap(fresh, 'if-empty', later);
    expect(getSeededAt(fresh)).toBe(now.toISOString());
  });

  it("bootstrap 'always' reseeds", () => {
    bootstrap(db, 'if-empty', now);
    const later = new Date(now.getTime() + 3_600_000);
    bootstrap(db, 'always', later);
    expect(getSeededAt(db)).toBe(later.toISOString());
    expect(listOrders(db, {}, later)).toHaveLength(15);
  });
});
