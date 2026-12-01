import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { CUSTOMER_ID, freeLabourFor, freeMachineFor, seedWorkflow } from '../helpers/fixtures';
import { orders } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import {
  completeStep, createCustomerOrder, getCustomerOrder, getOrderByCode, getOrderRoute, listCustomerOrders, listOrderRows, listOrders, readyToShip, startStep,
} from '@/modules/production';
import { eventsOfType } from '@/modules/traceability';

/** A customer order of several items, each its own production order (ADR-41). */
const now = new Date('2026-11-30T05:00:00.000Z');
const ctx = { actor: 'Dr. Mali', now };
let db: Db;
let prod: Record<string, number>;
beforeEach(() => {
  db = createTestDb();
  ({ prod } = seedWorkflow(db));
});

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);
const place = (items: unknown, over: Record<string, unknown> = {}) => createCustomerOrder(db, {
  customerId: CUSTOMER_ID, caseRef: 'CASE-9', dueDate: '2026-12-20', items, ...over,
}, ctx);
const row = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;
function finish(id: number) {
  while (row(id).status === 'ACTIVE') {
    if (row(id).stage === 'WAITING') must(startStep(db, { orderId: id, version: row(id).version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx));
    const o = row(id);
    const actuals = getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
      .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
    must(completeStep(db, { orderId: id, version: o.version, actuals }, ctx));
  }
}

describe('placing a customer order', () => {
  it('makes one production order per item, sharing customer, case and due date', () => {
    const r = must(place([{ productId: prod.CRANIAL, quantity: 2 }, { productId: prod['KNEE-GUIDE'], quantity: 1 }]));
    expect(r.code).toBe('CO-0001');
    expect(r.orders).toHaveLength(2);
    const [a, b] = r.orders.map((o) => getOrderByCode(db, o.code, now)!);
    expect(a).toMatchObject({ product: 'Cranial plate', quantity: 2, caseRef: 'CASE-9', dueDate: '2026-12-20', priority: 'NORMAL', customerOrder: { code: 'CO-0001', item: 1, items: 2 } });
    expect(b).toMatchObject({ quantity: 1, customerOrder: { code: 'CO-0001', item: 2, items: 2 } });
    expect(a.customer?.id).toBe(CUSTOMER_ID);
    expect(b.route.map((s) => s.name)).not.toEqual(a.route.map((s) => s.name)); // each its own route
    expect(eventsOfType(db, a.id, 'CREATED')[0].payload).toMatchObject({ customerOrderCode: 'CO-0001', itemNo: 1 });
    expect(listOrders(db, { q: 'co-0001' }, now).map((o) => o.code).sort()).toEqual(r.orders.map((o) => o.code).sort());
    expect(must(place([{ productId: prod.CRANIAL, quantity: 1 }])).code).toBe('CO-0002');
  });

  it('a bad item names its row, and nothing is created', () => {
    const before = db.select().from(orders).all().length;
    expect(fail(place([]))).toMatchObject({ message: 'Add from 1 to 20 items', field: 'items' });
    expect(fail(place([{ productId: prod.CRANIAL, quantity: 1 }, { productId: null, quantity: 1 }]))).toMatchObject({ message: 'Choose a product', field: 'items.1.productId' });
    expect(fail(place([{ productId: prod.CRANIAL, quantity: 0 }]))).toMatchObject({ field: 'items.0.quantity' });
    expect(fail(place([{ productId: prod.CRANIAL, quantity: 1 }, { productId: prod.CRANIAL, quantity: 2 }])))
      .toMatchObject({ message: 'This product is already in the order — change its quantity instead', field: 'items.1.productId' });
    expect(fail(place([{ productId: prod.CRANIAL, quantity: 1 }], { dueDate: 'soon' }))).toMatchObject({ field: 'dueDate' });
    expect(fail(place(Array.from({ length: 21 }, () => ({ productId: prod.CRANIAL, quantity: 1 }))))).toMatchObject({ field: 'items' });
    expect(db.select().from(orders).all()).toHaveLength(before);
    expect(listCustomerOrders(db, CUSTOMER_ID, now)).toEqual([]);
  });
});

describe('a customer order follows its items', () => {
  it('stays active until every item is finished', () => {
    const r = must(place([{ productId: prod.CRANIAL, quantity: 1 }, { productId: prod['KNEE-GUIDE'], quantity: 1 }]));
    expect(getCustomerOrder(db, 'co-0001', now)).toMatchObject({ status: 'ACTIVE', finished: 0 });
    finish(r.orders[0].id);
    expect(getCustomerOrder(db, 'CO-0001', now)).toMatchObject({ status: 'ACTIVE', finished: 1 });
    finish(r.orders[1].id);
    const done = getCustomerOrder(db, 'CO-0001', now)!;
    expect(done).toMatchObject({ status: 'COMPLETED', finished: 2 });
    expect(done.items.map((o) => o.customerOrder!.item)).toEqual([1, 2]);
    expect(listCustomerOrders(db, CUSTOMER_ID, now).map((c) => c.code)).toEqual(['CO-0001']);
    expect(listCustomerOrders(db, 999, now)).toEqual([]);
  });
});

describe('the staff Orders list (ADR-49)', () => {
  const codes = (f = {}) => listOrderRows(db, f, now).map((r) => (r.kind === 'ORDER' ? r.order.code : r.group.code));

  it('lists a customer order as one order; its items show under it only with sub-orders', () => {
    const before = codes();
    const r = must(place([{ productId: prod.CRANIAL, quantity: 1 }, { productId: prod['KNEE-GUIDE'], quantity: 1 }]));
    const [a, b] = r.orders.map((o) => o.code);
    expect(codes()).toEqual(['CO-0001', ...before]);
    const row = listOrderRows(db, { subOrders: true }, now)[0];
    expect(row).toMatchObject({ kind: 'CUSTOMER_ORDER', group: { code: 'CO-0001' } });
    expect(row.kind === 'CUSTOMER_ORDER' && row.items.map((o) => o.code)).toEqual([a, b]);
    expect(codes({ subOrders: true })).not.toContain(a); // items are listed under their customer order, not on their own
    expect(codes({ q: b })).toEqual(['CO-0001']); // searching an item finds its order
  });

  it('ships when every item is finished: active until then, and filtered by its own status', () => {
    const r = must(place([{ productId: prod.CRANIAL, quantity: 1 }, { productId: prod['KNEE-GUIDE'], quantity: 1 }]));
    finish(r.orders[0].id);
    expect(readyToShip(getCustomerOrder(db, 'CO-0001', now)!)).toBe(false);
    expect(codes({ status: 'COMPLETED' })).not.toContain('CO-0001');
    expect(codes({ status: 'ACTIVE' })).toContain('CO-0001');
    finish(r.orders[1].id);
    expect(readyToShip(getCustomerOrder(db, 'CO-0001', now)!)).toBe(true);
    expect(codes({ status: 'COMPLETED' })).toContain('CO-0001');
    expect(codes({ status: 'ACTIVE' })).not.toContain('CO-0001');
  });
});
