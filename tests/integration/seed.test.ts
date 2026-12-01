import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '@/shared/db/client';
import { orderEvents, orders, stockMovements } from '@/shared/db/schema';
import { assertStockReconciles, createTestDb } from '../helpers/db';
import { bootstrap, getSeededAt, insertDefinitions, isEmpty, seedDemo } from '@/seed/seed';
import { sql } from 'drizzle-orm';
import {
  cancelOrder, createOrder, getBoard, getKpis, getLabourOptions, getOrderProgress, listOrders, startStep,
} from '@/modules/production';
import { listLabour, listRoles } from '@/modules/workforce';
import { listCustomers } from '@/modules/customers';
import { DEMO_PASSWORD, listUsers, signIn } from '@/modules/identity';
import { eventsOfType, timeline } from '@/modules/traceability';
import { getResourceByCode, getLowStock, listResources } from '@/modules/inventory';
import { getReceiptByCode, listReceipts } from '@/modules/purchasing';
import { getProductByCode } from '@/modules/catalog';

const origTz = process.env.TZ;
process.env.TZ = 'Asia/Bangkok';
afterAll(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

const now = new Date('2026-11-25T08:00:00.000Z'); // 15:00 Bangkok
// Lot expiry is judged against the clock (ADR-35); pin it to the seed's "now" so the numbers do not drift.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => { vi.useRealTimers(); });

describe('seedDemo end state', () => {
  let db: Db;
  beforeAll(() => {
    db = createTestDb();
    seedDemo(db, now);
  });

  it('creates 15 orders: 2 completed, 1 cancelled, 12 active, and the kit\'s 2 sub-orders', () => {
    const kit = listOrders(db, {}, now).find((o) => o.code === 'ORD-0015')!;
    // 2 kits: 8 screws, 6 of them in stock; 4 rods, none.
    expect(kit.subOrders.map((s) => [s.code, s.product, s.quantity])).toEqual([['SUB-0001', 'Spinal rod', 4], ['SUB-0002', 'Pedicle screw', 2]]);
    const all = listOrders(db, {}, now);
    expect(all).toHaveLength(15);
    expect(all.every((o) => o.productRevision === 1)).toBe(true);
    expect(new Set(all.map((o) => o.product)).size).toBe(9);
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

  it('cancels ORD-0004 (KNEE-GUIDE) while in progress at SLS, releasing its PA12 reservation', () => {
    const [c] = listOrders(db, { status: 'CANCELLED' }, now);
    expect(c).toMatchObject({ code: 'ORD-0004', product: 'Knee cutting guide', stepName: '3D Printing (SLS polymer)' });
    const [ev] = eventsOfType(db, c.id, 'CANCELLED');
    expect((ev.payload as { reason: string }).reason).not.toBe('');
    expect((ev.payload as { releasedReservation: unknown[] }).releasedReservation.length).toBeGreaterThan(0);
    const releases = db.select().from(stockMovements).all()
      .filter((m) => m.orderId === c.id && m.type === 'RELEASE');
    expect(releases.length).toBeGreaterThan(0);
  });

  it('puts a different named person on every step in progress, and someone free for each waiting order (ADR-32)', () => {
    const active = listOrders(db, { status: 'ACTIVE' }, now);
    const working = active.filter((o) => o.stage === 'IN_PROGRESS');
    expect(working.every((o) => o.labour !== null)).toBe(true);
    expect(new Set(working.map((o) => o.labour!.id)).size).toBe(working.length);
    const free = getLabourOptions(db).filter((l) => l.busyOn === null);
    for (const o of active.filter((x) => x.stage === 'WAITING')) {
      expect(free.some((l) => l.stationIds.includes(o.stepId!)), `someone free for ${o.code}`).toBe(true);
    }
    expect(listRoles(db).map((r) => r.code).sort()).toEqual(['ENG', 'MACH', 'QA', 'TECH']);
    expect(listLabour(db)).toHaveLength(12);
    expect(eventsOfType(db, working[0].id, 'STARTED').at(-1)!.payload.labourName).toBe(working[0].labour!.name);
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
      productId: getProductByCode(db, 'CRANIAL')!.id, customerId: listCustomers(db)[0].id, caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-31',
    }, { actor: 'Tester', now });
    expect(r.ok && r.value.code).toBe('ORD-0016');
  });

  it('reconciles stock with the ledger', () => {
    assertStockReconciles(db);
  });

  it("today's material balances follow each order's product recipe", () => {
    // Argon, PACK and PA12 match the seed before products existed (opening argon 30 + PR-0002's 30;
    // ORD-0004's PA12 reservation was released on cancel). Ti-6Al-4V now depends on each product's
    // powder per unit (0.4–2.5 kg) instead of a flat 0.6.
    const snap = listResources(db).filter((r) => r.kind === 'MATERIAL')
      .map((r) => [r.code, r.onHand, r.reserved, r.available]);
    expect(snap).toEqual([
      ['ARGON', 22.8, 6, 16.8], ['PA12', 10, 0, 10], ['PACK', 37, 0, 27], ['TI64', 16.05, 2, 14.05],
    ]);
    // The 10 kits of PK-2610-X expired 3 days ago (ADR-35): on hand, not available.
    expect(listResources(db).find((r) => r.code === 'PACK')).toMatchObject({ expired: 10, hasExpiry: true });
  });

  it('seeds receipts PR-0001..0003: two posted with lots, one draft', () => {
    const all = listReceipts(db);
    expect(all.map((r) => [r.code, r.status])).toEqual([
      ['PR-0003', 'DRAFT'], ['PR-0002', 'POSTED'], ['PR-0001', 'POSTED'],
    ]);
    const first = getReceiptByCode(db, 'PR-0001')!;
    expect(first.note).toBe('Opening stock');
    expect(first.lines.every((l) => l.lot !== '' && l.stockQuantity === l.quantity)).toBe(true);
    expect(first.lines.find((l) => l.materialCode === 'PA12')!.quantity).toBe(10);
    const second = getReceiptByCode(db, 'PR-0002')!;
    expect(second.postedAt).toBe(new Date(now.getTime() - 5 * 86_400_000).toISOString());
    expect(second.lines).toMatchObject([{ materialCode: 'ARGON', quantity: 3, unit: 'cyl', stockQuantity: 30 }]);
    const draft = getReceiptByCode(db, 'PR-0003')!;
    expect(draft.lines).toMatchObject([{ materialCode: 'PACK', quantity: 2, unit: 'box', stockQuantity: null }]);
    const moves = db.select().from(stockMovements).all().filter((m) => m.type === 'RESTOCK');
    expect(moves.every((m) => m.receiptCode === 'PR-0001' || m.receiptCode === 'PR-0002')).toBe(true);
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

  // Content, not ids: ids keep counting up across reseeds (see the next test).
  const content = (d: Db) => listOrders(d, {}, now)
    .map((o) => [o.code, o.product, o.status, o.stepName, o.stage, o.reworkCount, o.version]);
  const ledger = (d: Db) => d.select().from(stockMovements).all()
    .map((m) => [m.type, m.quantity, m.orderCode, m.actor, m.at]);

  it('is deterministic and does not duplicate when run twice', () => {
    seedDemo(db, now);
    const first = counts(db);
    const firstOrders = content(db);
    const firstLedger = ledger(db);
    seedDemo(db, now);
    expect(counts(db)).toEqual(first);
    expect(content(db)).toEqual(firstOrders);
    expect(ledger(db)).toEqual(firstLedger);
    assertStockReconciles(db);
  });

  it('never reuses row ids after a reseed, so a stale tab gets NOT_FOUND', () => {
    seedDemo(db, now);
    const oldIds = db.select({ id: orders.id }).from(orders).all().map((r) => r.id);
    seedDemo(db, now);
    const newIds = db.select({ id: orders.id }).from(orders).all().map((r) => r.id);
    expect(Math.min(...newIds)).toBeGreaterThan(Math.max(...oldIds));
    const stale = startStep(db, { orderId: oldIds[oldIds.length - 1], version: 0, labourId: 1 }, { actor: 'x', now });
    expect(!stale.ok && stale.error.code).toBe('NOT_FOUND');
  });

  it('isEmpty is true before seeding and false after', () => {
    expect(isEmpty(db)).toBe(true);
    expect(getSeededAt(db)).toBeNull();
    seedDemo(db, now);
    expect(isEmpty(db)).toBe(false);
  });

  it('isEmpty treats a database without seeded_at as not seeded, even with a workflow in it', () => {
    insertDefinitions(db);
    expect(isEmpty(db)).toBe(true);
  });

  it('a seed that fails midway leaves the previous data and seeded_at untouched', () => {
    seedDemo(db, now);
    const before = { counts: counts(db), orders: content(db), ledger: ledger(db), seededAt: getSeededAt(db) };
    // Make one history command blow up deep into the reseed (after wipe, definitions, opening stock
    // and several orders' history).
    db.run(sql`CREATE TEMP TRIGGER boom BEFORE INSERT ON order_events
      WHEN NEW.order_code = 'ORD-0008' AND NEW.type = 'STARTED'
      BEGIN SELECT RAISE(ABORT, 'injected seed failure'); END`);
    expect(() => seedDemo(db, new Date(now.getTime() + 3_600_000))).toThrow(/injected seed failure/);
    db.run(sql`DROP TRIGGER boom`);
    expect(counts(db)).toEqual(before.counts);
    expect(content(db)).toEqual(before.orders);
    expect(ledger(db)).toEqual(before.ledger);
    expect(getSeededAt(db)).toBe(before.seededAt);
    expect(isEmpty(db)).toBe(false);
    assertStockReconciles(db);
  });

  it('a rule violation inside the seed transaction still rolls back only that command', () => {
    seedDemo(db, now);
    const ord = listOrders(db, {}, now).find((o) => o.status === 'ACTIVE')!;
    const before = counts(db);
    db.transaction(() => {
      const r = startStep(db, { orderId: ord.id, version: ord.version + 99, labourId: 1 }, { actor: 'x', now });
      expect(!r.ok && r.error.code).toBe('STALE_VERSION');
      const c = createOrder(db, {
        productId: getProductByCode(db, 'SPINE')!.id, customerId: listCustomers(db)[0].id, caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-31',
      }, { actor: 'x', now });
      expect(c.ok).toBe(true);
      // A failing command after a successful one: its own writes roll back, the earlier ones stay.
      const bad = cancelOrder(db, { orderId: ord.id, version: ord.version + 99 }, { actor: 'x', now });
      expect(bad.ok).toBe(false);
    });
    expect(counts(db)).toEqual({ ...before, orders: before.orders + 1, events: before.events + 1 });
  });

  it("bootstrap 'if-empty' migrates and seeds a fresh db, then leaves it alone", () => {
    const fresh = openDb(':memory:');
    bootstrap(fresh, 'if-empty', now);
    expect(getSeededAt(fresh)).toBe(now.toISOString());
    const later = new Date(now.getTime() + 3_600_000);
    bootstrap(fresh, 'if-empty', later);
    expect(getSeededAt(fresh)).toBe(now.toISOString());
  });

  it('a fresh start creates every demo account, staff and customer, and each can sign in', () => {
    const fresh = openDb(':memory:');
    bootstrap(fresh, 'if-empty', now);
    expect(listUsers(fresh).map((u) => [u.username, u.role]).sort()).toEqual([
      ['admin', 'ADMIN'], ['customer', 'CUSTOMER'], ['operator', 'OPERATOR'], ['planner', 'PLANNER'], ['qa', 'QA'],
    ]);
    for (const username of ['admin', 'planner', 'operator', 'qa', 'customer']) {
      expect(signIn(fresh, { username, password: DEMO_PASSWORD }, now).ok, username).toBe(true);
    }
  });

  it("bootstrap 'always' reseeds", () => {
    bootstrap(db, 'if-empty', now);
    const later = new Date(now.getTime() + 3_600_000);
    bootstrap(db, 'always', later);
    expect(getSeededAt(db)).toBe(later.toISOString());
    expect(listOrders(db, {}, later)).toHaveLength(15);
  });
});
