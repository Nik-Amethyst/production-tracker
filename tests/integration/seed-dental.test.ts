import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type Db } from '@/shared/db/client';
import { orders, stockMovements, users } from '@/shared/db/schema';
import { assertStockReconciles, createTestDb } from '../helpers/db';
import { bootstrap, getSeededAt, seedDemo } from '@/seed/seed';
import { DATASETS } from '@/seed/datasets';
import { DATASET_OPTIONS, isDatasetKey } from '@/seed/dataset-options';
import { REMAKE_REASON } from '@/seed/dental';
import { getCustomerOrder, getKpis, getOrderProgress, listOrders, readyToShip } from '@/modules/production';
import { listCustomers } from '@/modules/customers';
import { listRoles } from '@/modules/workforce';
import { eventsOfType } from '@/modules/traceability';
import { getResourceByCode } from '@/modules/inventory';
import { listReceipts } from '@/modules/purchasing';
import { DEMO_PASSWORD } from '@/modules/identity';
import { nextCacheMock, nextHeadersMock, nextNavigationMock, signInAs, useDb } from '../helpers/action-session';

vi.mock('next/headers', () => nextHeadersMock());
vi.mock('next/cache', () => nextCacheMock());
vi.mock('next/navigation', () => nextNavigationMock());

const staff = await import('@/app/actions');

const origTz = process.env.TZ;
process.env.TZ = 'Asia/Bangkok';
afterAll(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

const now = new Date('2026-11-25T08:00:00.000Z'); // 15:00 Bangkok
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => { vi.useRealTimers(); });

describe('the data set registry (ADR-51)', () => {
  it('has the classic, dental, joints and guides data, each with a name and a description', () => {
    expect(DATASET_OPTIONS.map((o) => o.key)).toEqual(['classic', 'dental', 'joints', 'guides']);
    for (const o of DATASET_OPTIONS) {
      expect(DATASETS[o.key]).toMatchObject({ label: o.label, description: o.description });
      expect(o.label.length).toBeGreaterThan(0);
      expect(o.description.length).toBeGreaterThan(0);
    }
    expect(isDatasetKey('dental')).toBe(true);
    expect(isDatasetKey('nope')).toBe(false);
    expect(isDatasetKey('toString')).toBe(false);
    expect(isDatasetKey(undefined)).toBe(false);
  });

  it('refuses to seed an unknown data set and leaves the data as it was', () => {
    const db = createTestDb();
    seedDemo(db, now);
    const seededAt = getSeededAt(db);
    const count = db.select().from(orders).all().length;
    expect(() => seedDemo(db, now, 'nope' as never)).toThrow(/Unknown demo data set/);
    expect(getSeededAt(db)).toBe(seededAt);
    expect(db.select().from(orders).all()).toHaveLength(count);
  });
});

describe('seedDemo(dental) end state', () => {
  let db: Db;
  beforeAll(() => {
    db = createTestDb();
    seedDemo(db, now, 'dental');
  });
  const card = (code: string) => listOrders(db, {}, now).find((o) => o.code === code)!;

  it('has its own stations, people, machines and customers', () => {
    expect(getResourceByCode(db, 'TI64')).toBeNull();
    expect(getResourceByCode(db, 'ZRDISC')).toMatchObject({ name: 'Zirconia disc 98 mm' });
    expect(listRoles(db).map((r) => r.code).sort()).toEqual(['DES', 'MACH', 'QA', 'TECH']);
    expect(listCustomers(db).map((c) => c.code).sort()).toEqual(['BDC', 'CMDH', 'KKDL', 'PKI', 'SSD']);
  });

  it('creates 18 orders: 7 completed, 1 cancelled, 10 active, one late and two at risk', () => {
    const all = listOrders(db, {}, now);
    expect(all.map((o) => o.code).sort()).toEqual(Array.from({ length: 18 }, (_, i) => `ORD-${String(i + 1).padStart(4, '0')}`));
    expect(new Set(all.map((o) => o.product)).size).toBe(6);
    expect(getKpis(db, now)).toMatchObject({ active: 10, completed: 7, cancelled: 1, late: 1, atRisk: 2 });
    expect(all.filter((o) => o.late).map((o) => o.code)).toEqual(['ORD-0007']);
    expect(all.filter((o) => o.atRisk).map((o) => o.code).sort()).toEqual(['ORD-0011', 'ORD-0016']);
    // Active orders are spread over the floor: waiting or in progress at 8 of the 9 stations (all but sintering).
    const active = all.filter((o) => o.status === 'ACTIVE');
    expect(new Set(active.map((o) => o.stepName)).size).toBe(8);
    expect(active.filter((o) => o.stage === 'IN_PROGRESS').map((o) => o.code).sort())
      .toEqual(['ORD-0010', 'ORD-0011', 'ORD-0013', 'ORD-0016', 'ORD-0018']);
  });

  it('has one crown order remade after QC, back to milling', () => {
    const reworked = listOrders(db, {}, now).filter((o) => o.reworkCount > 0);
    expect(reworked.map((o) => o.code)).toEqual(['ORD-0006']);
    const [fail] = eventsOfType(db, reworked[0].id, 'INSPECTION_FAILED');
    expect(fail.payload).toMatchObject({ reason: REMAKE_REASON });
    expect(getOrderProgress(db, reworked[0].id).find((p) => p.step.code === 'MILL')!.visits).toBe(2);
  });

  it('cancelled a guide while it was printing', () => {
    expect(card('ORD-0005')).toMatchObject({ status: 'CANCELLED', product: 'Surgical drill guide', stepName: 'Guide Printing (SLA)' });
    const [ev] = eventsOfType(db, card('ORD-0005').id, 'CANCELLED');
    expect(ev.payload).toMatchObject({ reason: 'Patient chose a removable denture instead' });
  });

  it('a kit order reserved the fixtures in stock and made sub-orders for the rest', () => {
    expect(card('ORD-0014').subOrders.map((s) => [s.code, s.product, s.quantity]))
      .toEqual([['SUB-0001', 'Cover screw', 6], ['SUB-0002', 'Healing abutment', 8]]);
  });

  it('the urgent bridge order is short of zirconia until the draft receipt is posted', () => {
    expect(card('ORD-0017').shortages.map((s) => s.name)).toEqual(['Zirconia disc 98 mm']);
    expect(listReceipts(db).find((r) => r.status === 'DRAFT')).toMatchObject({ supplier: 'Dental Ceramics Supply' });
  });

  it('has three customer orders: shipped, ready to ship, and part finished', () => {
    const shipped = getCustomerOrder(db, 'CO-0001', now)!;
    expect(shipped.shipped).toMatchObject({ reference: 'Kerry Express KEX-2611-0418' });
    expect(shipped.items.map((o) => [o.code, o.location])).toEqual([['ORD-0002', 'Shipped'], ['ORD-0003', 'Shipped']]);
    for (const o of shipped.items) expect(eventsOfType(db, o.id, 'SHIPPED')).toHaveLength(1);
    // The demo customer account's customer, so the portal shows a shipped order.
    expect(listCustomers(db).find((c) => c.id === shipped.customerId)!.code).toBe('BDC');

    const ready = getCustomerOrder(db, 'CO-0002', now)!;
    expect(ready.shipped).toBeNull();
    expect(readyToShip(ready)).toBe(true);

    const part = getCustomerOrder(db, 'CO-0003', now)!;
    expect(readyToShip(part)).toBe(false);
    expect(part.finished).toBe(1);
    expect(part.items.map((o) => o.status)).toEqual(['COMPLETED', 'ACTIVE']);
  });

  it('reconciles the stock ledger', () => {
    assertStockReconciles(db);
  });
});

describe('switching data sets', () => {
  const content = (d: Db) => listOrders(d, {}, now)
    .map((o) => [o.code, o.product, o.status, o.stepName, o.stage, o.reworkCount, o.version]);
  const ledger = (d: Db) => d.select().from(stockMovements).all()
    .map((m) => [m.type, m.quantity, m.orderCode, m.actor, m.at]);

  it('dental then classic gives exactly the classic data, and back again', () => {
    const fresh = createTestDb();
    seedDemo(fresh, now);
    const fromDental = createTestDb();
    seedDemo(fromDental, now, 'dental');
    const dental = { orders: content(fromDental), ledger: ledger(fromDental) };
    seedDemo(fromDental, now, 'classic');
    expect(content(fromDental)).toEqual(content(fresh));
    expect(ledger(fromDental)).toEqual(ledger(fresh));
    seedDemo(fromDental, now, 'dental');
    expect({ orders: content(fromDental), ledger: ledger(fromDental) }).toEqual(dental);
    assertStockReconciles(fromDental);
  });

  it('bootstrap seeds the chosen data set and links the demo customer account to its customer', () => {
    const db = openDb(':memory:');
    bootstrap(db, 'always', now, 'dental');
    const account = db.select().from(users).where(eq(users.username, 'customer')).get()!;
    expect(listCustomers(db).find((c) => c.id === account.customerId)!.code).toBe('BDC');
  });
});

describe('resetDemoAction and the data set', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    bootstrap(db, 'always', new Date());
    useDb(db);
    signInAs(db, 'admin', DEMO_PASSWORD);
  });

  it('refuses an unknown data set and changes nothing', async () => {
    const seededAt = getSeededAt(db);
    for (const bad of ['nope', '', 42, null, { key: 'dental' }, '__proto__']) {
      expect(await staff.resetDemoAction(bad)).toEqual({ ok: false, error: 'Unknown demo data set. Reload the page.' });
    }
    expect(getSeededAt(db)).toBe(seededAt);
    expect(listCustomers(db).some((c) => c.code === 'LSMC')).toBe(true);
  });

  it('loads the chosen data set, and classic when none is given', async () => {
    expect(await staff.resetDemoAction('dental')).toMatchObject({ ok: true, message: 'Demo data loaded: Dental implants & restorations' });
    expect(listCustomers(db).some((c) => c.code === 'BDC')).toBe(true);
    expect(await staff.resetDemoAction()).toMatchObject({ ok: true });
    expect(listCustomers(db).some((c) => c.code === 'LSMC')).toBe(true);
  });

  it('still needs demo.reset: a planner is refused before the data set is looked at', async () => {
    signInAs(db, 'planner', DEMO_PASSWORD);
    const r = await staff.resetDemoAction('dental');
    expect(r.ok).toBe(false);
    expect(listCustomers(db).some((c) => c.code === 'LSMC')).toBe(true);
  });
});
