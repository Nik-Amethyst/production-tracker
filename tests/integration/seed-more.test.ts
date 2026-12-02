import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDb, assertStockReconciles } from '../helpers/db';
import { getLoadedDataset, seedDemo } from '@/seed/seed';
import { getCustomerOrder, getKpis, listOrders, readyToShip } from '@/modules/production';
import { listCustomers } from '@/modules/customers';

// ADR-53: two more demo data sets, replayed by the same seed as the classic and dental ones.
const origTz = process.env.TZ;
process.env.TZ = 'Asia/Bangkok';
afterAll(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });
const now = new Date('2026-12-02T08:00:00.000Z');
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => { vi.useRealTimers(); });

describe.each([
  { key: 'joints' as const, orders: 13, demoCustomer: 'ROH', shortProduct: 'Knee femoral component', reworked: 'ORD-0008' },
  { key: 'guides' as const, orders: 12, demoCustomer: 'CPMC', shortProduct: 'Knee cutting guide', reworked: 'ORD-0007' },
])('seedDemo($key)', ({ key, orders, demoCustomer, shortProduct, reworked }) => {
  const db = createTestDb();
  beforeAll(() => seedDemo(db, now, key));
  const all = () => listOrders(db, { subOrders: true }, now);

  it('reconciles its stock and records which data set is loaded', () => {
    assertStockReconciles(db);
    expect(getLoadedDataset(db)).toBe(key);
    expect(listCustomers(db).some((c) => c.code === demoCustomer)).toBe(true);
  });

  it(`has ${orders} orders covering every state: finished, cancelled, late, at risk, short, reworked`, () => {
    const os = all().filter((o) => o.code.startsWith('ORD-'));
    expect(os).toHaveLength(orders);
    const k = getKpis(db, now);
    expect(k.completed).toBeGreaterThan(0);
    expect(k.cancelled).toBe(1);
    expect(k.late).toBeGreaterThan(0);
    expect(k.atRisk).toBeGreaterThan(0);
    expect(os.filter((o) => o.status === 'ACTIVE' && o.shortages.length > 0).map((o) => o.product)).toEqual([shortProduct]);
    expect(os.find((o) => o.code === reworked)!.reworkCount).toBe(1);
  });

  it('has one customer order shipped and one ready to ship', () => {
    const co1 = getCustomerOrder(db, 'CO-0001', now)!;
    const co2 = getCustomerOrder(db, 'CO-0002', now)!;
    expect(co1.shipped?.reference).toBeTruthy();
    expect(readyToShip(co2)).toBe(true);
  });
});

describe('the joints kit makes sub-orders for the trays it lacks', () => {
  it('SUB-0001 makes tibial trays for the knee kit', () => {
    const db = createTestDb();
    seedDemo(db, now, 'joints');
    const subs = listOrders(db, { subOrders: true }, now).filter((o) => o.code.startsWith('SUB-'));
    expect(subs.map((o) => o.product)).toEqual(['Tibial tray']);
  });
});
