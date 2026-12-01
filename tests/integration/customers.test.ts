import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { CUSTOMER_ID, freeLabourFor, freeMachineFor, seedWorkflow } from '../helpers/fixtures';
import { orders } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import {
  createCustomer, deleteCustomer, getCustomer, listCustomers, setCustomerActive, updateCustomer,
} from '@/modules/customers';
import { getProductByCode, saveDefinition } from '@/modules/catalog';
import {
  completeStep, createOrder, findOrdersForTrace, getOrderByCode, getOrderRoute, isCustomerUsed, listOrders, startStep,
} from '@/modules/production';
import { eventsOfType } from '@/modules/traceability';
import { productDefinition, PRODUCTS, type StationCode } from '@/seed/data';

/** Customers on orders and a serial or lot on every finished device (ADR-36). */
const origTz = process.env.TZ;
process.env.TZ = 'Asia/Bangkok';
const now = new Date('2026-11-29T05:00:00.000Z'); // 29 Nov 2026, 12:00 Bangkok
const ctx = { actor: 'Nok', now };
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => {
  vi.useRealTimers();
  if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz;
});

let db: Db;
let prod: Record<string, number>;
let res: Record<string, number>;
let st: Record<StationCode, number>;
beforeEach(() => {
  db = createTestDb();
  ({ prod, res, st } = seedWorkflow(db));
});

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);
const order = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const newOrder = (product: string, quantity = 1, customerId: unknown = CUSTOMER_ID) => createOrder(db, {
  productId: prod[product], customerId, caseRef: '', quantity, priority: 'NORMAL', dueDate: '2026-12-20', acceptShortage: true,
}, ctx);
function finish(id: number) {
  while (order(id).status === 'ACTIVE') {
    if (order(id).stage === 'WAITING') must(startStep(db, { orderId: id, version: order(id).version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx));
    const o = order(id);
    const actuals = getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
      .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
    must(completeStep(db, { orderId: id, version: o.version, actuals }, ctx));
  }
  return order(id);
}

describe('customers in Setup', () => {
  it('create, edit with the version lock, archive', () => {
    const id = must(createCustomer(db, { code: 'nwh', name: 'Northwest Hospital', email: 'or@nwh.example', phone: '02 1' })).id;
    const c = getCustomer(db, id)!;
    expect(c).toMatchObject({ code: 'NWH', name: 'Northwest Hospital', contactName: '', active: true });
    must(updateCustomer(db, { id, name: 'Northwest General', contactName: 'Dr. A', version: c.version }));
    expect(fail(updateCustomer(db, { id, name: 'Other', version: c.version })).code).toBe('STALE_VERSION');
    must(setCustomerActive(db, { id, active: false }));
    expect(listCustomers(db).map((x) => x.code)).toEqual(['TEST']);
    expect(listCustomers(db, { includeArchived: true }).map((x) => x.code)).toEqual(['NWH', 'TEST']);
  });

  it('refuses a duplicate code and a bad email', () => {
    expect(fail(createCustomer(db, { code: 'TEST', name: 'X' }))).toMatchObject({ message: 'Code TEST is already used', field: 'code' });
    expect(fail(createCustomer(db, { code: 'X1', name: 'X', email: 'not-an-email' }))).toMatchObject({ message: 'Enter a valid email address', field: 'email' });
  });

  it('a customer with orders is archived, not deleted', () => {
    const lone = must(createCustomer(db, { code: 'LONE', name: 'Lone Clinic' })).id;
    must(deleteCustomer(db, { id: lone }, (tx, cid) => isCustomerUsed(tx, cid)));
    must(newOrder('CRANIAL'));
    expect(fail(deleteCustomer(db, { id: CUSTOMER_ID }, (tx, cid) => isCustomerUsed(tx, cid))))
      .toMatchObject({ code: 'IN_USE', message: 'Test Hospital has orders — archive them instead.' });
  });
});

describe('every order names its customer', () => {
  it('a new order needs an active customer', () => {
    expect(fail(newOrder('CRANIAL', 1, null))).toMatchObject({ code: 'INVALID_INPUT', message: 'Choose a customer', field: 'customerId' });
    expect(fail(newOrder('CRANIAL', 1, 999))).toMatchObject({ message: 'Choose a customer', field: 'customerId' });
    must(setCustomerActive(db, { id: CUSTOMER_ID, active: false }));
    expect(fail(newOrder('CRANIAL'))).toMatchObject({ message: 'Test Hospital is archived — choose another customer' });
  });

  it('the order, its card and its CREATED event carry the customer', () => {
    const { id, code } = must(newOrder('CRANIAL'));
    expect(getOrderByCode(db, code, now)!.customer).toEqual({ id: CUSTOMER_ID, code: 'TEST', name: 'Test Hospital' });
    expect(eventsOfType(db, id, 'CREATED')[0].payload).toMatchObject({ customerId: CUSTOMER_ID, customerCode: 'TEST', customer: 'Test Hospital' });
    expect(listOrders(db, { q: 'test hosp' }, now).map((o) => o.code)).toEqual([code]);
  });
});

describe('serial or lot on every finished device', () => {
  /** Re-save CRANIAL's definition with this tracking (the seed's metal implants are SERIAL). */
  function trackCranial(tracking: 'SERIAL' | 'LOT') {
    const p = getProductByCode(db, 'CRANIAL')!;
    const def = productDefinition(PRODUCTS.find((x) => x.code === 'CRANIAL')!, res, st);
    must(saveDefinition(db, { id: p.id, revision: p.revision, definition: { ...def, hasSerial: tracking === 'SERIAL', hasLot: tracking === 'LOT' } }, ctx));
  }

  it('a serial-tracked product gets one serial per unit; numbering continues through the day', () => {
    trackCranial('SERIAL');
    const a = finish(must(newOrder('CRANIAL', 2)).id);
    expect(getOrderByCode(db, a.code, now)!.deviceIds).toEqual(['SN-CRANIAL-261129-01', 'SN-CRANIAL-261129-02']);
    expect(eventsOfType(db, a.id, 'FINISHED')[0].payload).toMatchObject({ serials: ['SN-CRANIAL-261129-01', 'SN-CRANIAL-261129-02'] });
    const b = finish(must(newOrder('CRANIAL', 1)).id);
    expect(getOrderByCode(db, b.code, now)!.deviceIds).toEqual(['SN-CRANIAL-261129-03']);
  });

  it('a lot-tracked product gets one lot for the order', () => {
    const o = finish(must(newOrder('KNEE-GUIDE', 3)).id);
    expect(getOrderByCode(db, o.code, now)).toMatchObject({ hasLot: true, hasSerial: false, deviceIds: ['LOT-KNEE-GUIDE-261129-01'] });
    expect(eventsOfType(db, o.id, 'FINISHED')[0].payload).toMatchObject({ lot: 'LOT-KNEE-GUIDE-261129-01' });
  });

  it('the order keeps the tracking it was created with', () => {
    expect(getProductByCode(db, 'CRANIAL')!).toMatchObject({ hasSerial: true, hasLot: false });
    const { id } = must(newOrder('CRANIAL', 2));
    trackCranial('LOT');
    expect(getOrderByCode(db, finish(id).code, now)!.deviceIds).toEqual(['SN-CRANIAL-261129-01', 'SN-CRANIAL-261129-02']);
    expect(getOrderByCode(db, finish(must(newOrder('CRANIAL', 2)).id).code, now)!.deviceIds).toEqual(['LOT-CRANIAL-261129-01']);
  });

  it('trace: a serial, a lot or an order code leads back to its one order, any case', () => {
    trackCranial('SERIAL');
    const o = finish(must(newOrder('CRANIAL', 2)).id);
    const k = finish(must(newOrder('KNEE-GUIDE')).id);
    expect(findOrdersForTrace(db, 'sn-cranial-261129-02', now).map((x) => x.code)).toEqual([o.code]);
    expect(findOrdersForTrace(db, ' LOT-KNEE-GUIDE-261129-01 ', now).map((x) => x.code)).toEqual([k.code]);
    expect(findOrdersForTrace(db, k.code.toLowerCase(), now).map((x) => x.code)).toEqual([k.code]);
    expect(findOrdersForTrace(db, 'SN-CRANIAL', now)).toEqual([]);
    expect(listOrders(db, { q: 'SN-CRANIAL-261129' }, now).map((x) => x.code)).toEqual([o.code]);
  });
});
