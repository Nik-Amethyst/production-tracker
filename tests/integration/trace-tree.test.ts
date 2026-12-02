import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDb } from '../helpers/db';
import { seedDemo } from '@/seed/seed';
import { traceOrders, type TraceNode } from '@/modules/production';

// ADR-54: trace a customer order down to its items and the sub-orders that made their parts.
const now = new Date('2026-12-02T08:00:00.000Z');
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => { vi.useRealTimers(); });
const shape = (n: TraceNode): unknown => ({ code: n.order.code, parts: n.parts.map(shape) });

describe('traceOrders', () => {
  const db = createTestDb();
  beforeAll(() => seedDemo(db, now, 'dental'));

  it('a customer order code gives the customer order and each of its items, in item order', () => {
    const t = traceOrders(db, ' co-0001 ', now);
    expect(t.customerOrder).toMatchObject({ code: 'CO-0001', finished: 2 });
    expect(t.customerOrder!.shipped?.reference).toBe('Kerry Express KEX-2611-0418');
    expect(t.orders.map(shape)).toEqual([{ code: 'ORD-0002', parts: [] }, { code: 'ORD-0003', parts: [] }]);
  });

  it('an order made of products comes with the sub-orders that make its parts', () => {
    const t = traceOrders(db, 'ORD-0014', now);
    expect(t.customerOrder).toBeNull();
    expect(t.orders.map(shape)).toEqual([{ code: 'ORD-0014', parts: [{ code: 'SUB-0001', parts: [] }, { code: 'SUB-0002', parts: [] }] }]);
  });

  it('serials still find their order; unknown codes find nothing', () => {
    const serial = traceOrders(db, 'ORD-0002', now).orders[0].order.deviceIds[0];
    expect(traceOrders(db, serial.toLowerCase(), now).orders.map((n) => n.order.code)).toEqual(['ORD-0002']);
    expect(traceOrders(db, 'CO-9999', now)).toEqual({ customerOrder: null, orders: [] });
    expect(traceOrders(db, '   ', now)).toEqual({ customerOrder: null, orders: [] });
  });
});
