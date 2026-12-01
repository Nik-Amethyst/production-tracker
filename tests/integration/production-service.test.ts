import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { assertStockReconciles, createTestDb } from '../helpers/db';
import { freeLabourFor, freeMachineFor, CUSTOMER_ID, seedWorkflow } from '../helpers/fixtures';
import { orderEvents, orderOperationLines, orders, resources, stockMovements } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { createResource, deleteResource, receive, setResourceActive, type Line } from '@/modules/inventory';
import { runCommand } from '@/shared/db/command';
import { describe as describeEvent } from '@/lib/order-history';
import { record, timeline as orderTimeline } from '@/modules/traceability';
import {
  createProduct, createStation, deleteProduct, deleteStation, getProductByCode,
  isResourceUsed as catalogUsesResource, saveDefinition, setProductActive, setStationActive,
} from '@/modules/catalog';
import {
  cancelOrder, checkOrderMaterials, completeStep, createOrder, failInspection, getBoard, getOrderRoute, isProductUsed, listOrders,
  isResourceUsed, isStationUsed, startStep, type StepDef,
} from '@/modules/production';
import { PRODUCTS, productDefinition, type StationCode } from '@/seed/data';

let db: Db;
let steps: StepDef[];
let res: Record<string, number>;
let st: Record<StationCode, number>;
let prod: Record<string, number>;
const ctx = { actor: 'alice', now: new Date('2026-03-10T10:00:00.000Z') };

/** CRANIAL's route is the original 7-step metal workflow with the original recipes. */
let baseInput: { productId: number | string; customerId?: number | string; caseRef: string; quantity: number | string; priority: string; dueDate: string };

beforeEach(() => {
  db = createTestDb();
  ({ steps, res, st, prod } = seedWorkflow(db));
  baseInput = { productId: prod.CRANIAL, customerId: CUSTOMER_ID, caseRef: 'C-1', quantity: 1, priority: 'NORMAL', dueDate: '2026-03-20' };
});

const order = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const resource = (code: string) => db.select().from(resources).where(eq(resources.id, res[code])).get()!;
const movesOf = (orderId: number, type?: string) =>
  db.select().from(stockMovements)
    .where(type ? and(eq(stockMovements.orderId, orderId), eq(stockMovements.type, type)) : eq(stockMovements.orderId, orderId))
    .all();
const events = (id: number) => orderTimeline(db, id);

function create(over: Partial<typeof baseInput> = {}): number {
  const r = createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, ...over }, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.value.id;
}

/** The order's copied route. */
const route = (id: number) => getOrderRoute(db, id);
/** The order's operation at a station (operation ids are per order). */
const opAt = (id: number, code: StationCode) => route(id).find((s) => s.stationId === st[code])!.id;

/** Planned lines of the order's current operation, from its own copied route. */
function planned(id: number): Line[] {
  const o = order(id);
  const step = route(id).find((s) => s.id === o.currentOperationId)!;
  return step.recipe.map((l) => ({ resourceId: l.resourceId, quantity: l.quantityPerUnit * o.quantity }));
}

function start(id: number) {
  return startStep(db, { orderId: id, version: order(id).version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx);
}
function complete(id: number, actuals = planned(id)) {
  return completeStep(db, { orderId: id, version: order(id).version, actuals }, ctx);
}
function mustOk<T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
/** Advance order through steps until it is WAITING at stepIndex (0-based). */
function advanceTo(id: number, stepIndex: number) {
  while (order(id).currentStepId !== steps[stepIndex].id) {
    mustOk(start(id));
    mustOk(complete(id));
  }
}

describe('createOrder', () => {
  it('creates ORD-0001 at step 1 WAITING, version 0, one CREATED event; then ORD-0002', () => {
    const r = createOrder(db, baseInput, ctx);
    expect(r.ok).toBe(true);
    const v = mustOk(r);
    expect(v.code).toBe('ORD-0001');
    const o = order(v.id);
    expect(o).toMatchObject({
      status: 'ACTIVE', currentStepId: steps[0].id, stage: 'WAITING', version: 0, reworkCount: 0,
      productId: prod.CRANIAL, product: 'Cranial plate', productRevision: 1, createdAt: '2026-03-10T10:00:00.000Z',
    });
    expect(o.currentOperationId).toBe(route(v.id)[0].id);
    const ev = events(v.id);
    expect(ev.map((e) => e.type)).toEqual(['CREATED']);
    expect(ev[0]).toMatchObject({ orderCode: 'ORD-0001', actor: 'alice', at: '2026-03-10T10:00:00.000Z' });
    expect(mustOk(createOrder(db, baseInput, ctx)).code).toBe('ORD-0002');
    assertStockReconciles(db);
  });

  it('accepts form strings for quantity and productId', () => {
    const v = mustOk(createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, quantity: '3', productId: ` ${prod['KNEE-GUIDE']} ` }, ctx));
    expect(order(v.id)).toMatchObject({ quantity: 3, productId: prod['KNEE-GUIDE'], product: 'Knee cutting guide' });
  });

  it('refuses an unknown product as INVALID_INPUT on productId', () => {
    const r = createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, productId: 9999 }, ctx);
    expect(!r.ok && r.error).toEqual({ code: 'INVALID_INPUT', message: 'Choose a product', field: 'productId' });
    expect(db.select().from(orders).all()).toHaveLength(0);
  });

  it.each([
    ['quantity', 0], ['quantity', -1], ['quantity', 1.5], ['quantity', 'abc'], ['quantity', '1.5'],
    ['quantity', ''], ['quantity', 101], ['productId', ''], ['productId', 'abc'], ['productId', 1.5], ['productId', undefined],
    ['caseRef', 'x'.repeat(41)], ['priority', 'HIGH'], ['dueDate', '2026-02-30'], ['dueDate', '2026-3-1'],
  ])('rejects %s = %j with INVALID_INPUT and no order row', (field, value) => {
    const r = createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, [field]: value }, ctx);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('INVALID_INPUT');
    expect(!r.ok && r.error.field).toBe(field);
    expect(!r.ok && r.error.message.length).toBeGreaterThan(0);
    expect(db.select().from(orders).all()).toHaveLength(0);
    assertStockReconciles(db);
  });

  it('allows past due dates', () => {
    expect(createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, dueDate: '2020-01-01' }, ctx).ok).toBe(true);
  });
});

describe('happy path', () => {
  it('runs quantity 1 through every step to COMPLETED', () => {
    const id = create();
    for (let i = 0; i < steps.length; i++) {
      mustOk(start(id));
      expect(order(id).stage).toBe('IN_PROGRESS');
      const r = mustOk(complete(id));
      expect(r.finished).toBe(i === steps.length - 1);
    }
    const o = order(id);
    expect(o).toMatchObject({ status: 'COMPLETED', currentStepId: null, stage: null });
    const ev = events(id);
    expect(ev.at(-1)!.type).toBe('FINISHED');
    expect(ev.filter((e) => e.type === 'STARTED')).toHaveLength(7);
    expect(ev.filter((e) => e.type === 'COMPLETED_STEP')).toHaveLength(7);
    expect(resource('TI64')).toMatchObject({ onHand: 9.4, reserved: 0 });
    expect(resource('PACK')).toMatchObject({ onHand: 19, reserved: 0 });
    const done = ev.find((e) => e.type === 'COMPLETED_STEP' && e.stepId === steps[1].id)!;
    expect(done.stepName).toBe('3D Printing (SLM)');
    expect(done.payload.lines).toContainEqual({
      resourceId: res.TI64, resourceName: 'Ti-6Al-4V powder', unit: 'kg', planned: 0.6, actual: 0.6,
    });
    expect((done.payload.lines as unknown[]).length).toBe(3);
    // machine consumption recorded
    expect(movesOf(id, 'CONSUME').some((m) => m.resourceId === res.SLM && m.quantity === 6)).toBe(true);
    assertStockReconciles(db);
  });

  it('start reserves only material lines', () => {
    const id = create({ quantity: 2 });
    advanceTo(id, 1);
    mustOk(start(id));
    const reserves = movesOf(id, 'RESERVE');
    expect(reserves.map((m) => [m.resourceId, m.quantity]).sort()).toEqual(
      [[res.TI64, 1.2], [res.ARGON, 4]].sort(),
    );
    expect(resource('TI64').reserved).toBe(1.2);
    assertStockReconciles(db);
  });
});

describe('start rules', () => {
  it('refuses a third start at printing with AT_CAPACITY and no reserve', () => {
    const a = create(); const b = create(); const c = create();
    for (const id of [a, b, c]) advanceTo(id, 1);
    mustOk(start(a)); mustOk(start(b));
    const r = start(c);
    expect(!r.ok && r.error.code).toBe('AT_CAPACITY');
    expect(movesOf(c, 'RESERVE')).toHaveLength(0);
    expect(order(c).stage).toBe('WAITING');
    assertStockReconciles(db);
  });

  it('gives the exact shortfall copy', () => {
    // Burn powder via an overrun so that available is exactly 1.1.
    const burn = create({ quantity: 1 });
    advanceTo(burn, 1);
    mustOk(start(burn));
    mustOk(complete(burn, [
      { resourceId: res.TI64, quantity: 8.9 }, { resourceId: res.ARGON, quantity: 2 },
      { resourceId: res.SLM, quantity: 6 },
    ]));
    expect(resource('TI64').onHand).toBe(1.1);
    const big = mustOk(createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, quantity: 4, acceptShortage: true }, ctx)).id;
    advanceTo(big, 1);
    const r = start(big);
    expect(!r.ok && r.error.code).toBe('INSUFFICIENT_STOCK');
    expect(!r.ok && r.error.message).toBe('Ti-6Al-4V powder: need 2.4 kg, available 1.1 kg');
    expect(order(big).stage).toBe('WAITING');
    assertStockReconciles(db);
  });

  it('refuses start when not waiting', () => {
    const id = create();
    mustOk(start(id));
    const r = start(id);
    expect(!r.ok && r.error.code).toBe('WRONG_STAGE');
  });
});

describe('complete rules', () => {
  it('rejects actual powder above reservation + available (R4) with state unchanged', () => {
    const id = create();
    advanceTo(id, 1);
    mustOk(start(id));
    const before = order(id);
    const powder = resource('TI64');
    const avail = powder.onHand - powder.reserved;
    const actuals = planned(id).map((l) =>
      l.resourceId === res.TI64 ? { ...l, quantity: 0.6 + avail + 0.001 } : l);
    const r = complete(id, actuals);
    expect(!r.ok && r.error.code).toBe('OVER_AVAILABLE');
    expect(order(id)).toEqual(before);
    expect(movesOf(id, 'CONSUME').filter((m) => m.stepId === steps[1].id)).toHaveLength(0);
    expect(resource('TI64')).toEqual(powder);
    // exactly reservation + available is fine
    const ok2 = complete(id, planned(id).map((l) =>
      l.resourceId === res.TI64 ? { ...l, quantity: 0.6 + avail } : l));
    expect(ok2.ok).toBe(true);
    expect(resource('TI64').onHand).toBe(0);
    assertStockReconciles(db);
  });

  it.each([
    ['missing line', (p: Line[]) => p.slice(1)],
    ['extra line', (p: Line[]) => [...p, { resourceId: 999, quantity: 1 }]],
    ['duplicate line', (p: Line[]) => [...p, p[0]]],
    ['negative', (p: Line[]) => p.map((l, i) => (i === 0 ? { ...l, quantity: -1 } : l))],
    ['NaN', (p: Line[]) => p.map((l, i) => (i === 0 ? { ...l, quantity: NaN } : l))],
    ['over 1,000,000', (p: Line[]) => p.map((l, i) => (i === 0 ? { ...l, quantity: 1_000_001 } : l))],
  ])('rejects actuals with %s as INVALID_INPUT', (_name, mutate) => {
    const id = create();
    advanceTo(id, 1);
    mustOk(start(id));
    const r = complete(id, mutate(planned(id)));
    expect(!r.ok && r.error.code).toBe('INVALID_INPUT');
    expect(!r.ok && r.error.field).toBe('actuals');
    expect(order(id).stage).toBe('IN_PROGRESS');
    assertStockReconciles(db);
  });
});

describe('failInspection', () => {
  it('sends back to the chosen step, consumes QC resources, rework consumes again', () => {
    const id = create();
    advanceTo(id, 4);
    mustOk(start(id));
    const r = failInspection(db, {
      orderId: id, version: order(id).version, actuals: planned(id),
      reworkOperationId: opAt(id, 'PRINT'), reason: 'Porosity',
    }, ctx);
    expect(r.ok).toBe(true);
    expect(order(id)).toMatchObject({ currentStepId: steps[1].id, stage: 'WAITING', reworkCount: 1, status: 'ACTIVE' });
    const qcConsumes = movesOf(id, 'CONSUME').filter((m) => m.stepId === steps[4].id);
    expect(qcConsumes.map((m) => m.resourceId).sort()).toEqual([res.CMM]);
    const ev = events(id);
    expect(ev.slice(-2).map((e) => e.type)).toEqual(['INSPECTION_FAILED', 'REWORK_SENT']);
    expect(ev.at(-2)!.payload.reason).toBe('Porosity');
    expect((ev.at(-2)!.payload.lines as unknown[]).length).toBe(1);
    expect(ev.at(-1)!.payload).toEqual({
      toStepId: steps[1].id, toStepName: '3D Printing (SLM)', toOperationId: opAt(id, 'PRINT'), operationId: opAt(id, 'QC'),
    });

    mustOk(start(id));
    mustOk(complete(id));
    const powderConsumes = movesOf(id, 'CONSUME').filter((m) => m.resourceId === res.TI64);
    expect(powderConsumes).toHaveLength(2);
    expect(resource('TI64').onHand).toBe(8.8);
    assertStockReconciles(db);
  });

  it('refuses a fail outside an inspection step and a later rework target', () => {
    const id = create();
    mustOk(start(id));
    const r = failInspection(db, {
      orderId: id, version: order(id).version, actuals: planned(id), reworkOperationId: opAt(id, 'DESIGN'), reason: 'x',
    }, ctx);
    expect(!r.ok && r.error.code).toBe('NOT_INSPECTION');
    const q = create();
    advanceTo(q, 4);
    mustOk(start(q));
    const r2 = failInspection(db, {
      orderId: q, version: order(q).version, actuals: planned(q), reworkOperationId: opAt(q, 'CLEAN'), reason: 'x',
    }, ctx);
    expect(!r2.ok && r2.error.code).toBe('INVALID_REWORK_TARGET');
    expect(order(q).stage).toBe('IN_PROGRESS');
    assertStockReconciles(db);
  });
});

describe('free-text limits', () => {
  it('refuses a fail reason over 500 characters, with no side effects', () => {
    const id = create();
    advanceTo(id, 4);
    mustOk(start(id));
    const before = order(id);
    const r = failInspection(db, {
      orderId: id, version: before.version, actuals: planned(id), reworkOperationId: opAt(id, 'PRINT'), reason: 'x'.repeat(501),
    }, ctx);
    expect(!r.ok && r.error).toEqual({
      code: 'INVALID_INPUT', message: 'Reason must be 500 characters or fewer', field: 'reason',
    });
    expect(order(id)).toEqual(before);
    const okR = failInspection(db, {
      orderId: id, version: before.version, actuals: planned(id), reworkOperationId: opAt(id, 'PRINT'), reason: 'x'.repeat(500),
    }, ctx);
    expect(okR.ok).toBe(true);
  });

  it('refuses a cancel reason over 500 characters', () => {
    const id = create();
    const r = cancelOrder(db, { orderId: id, version: 0, reason: 'y'.repeat(501) }, ctx);
    expect(!r.ok && r.error).toEqual({
      code: 'INVALID_INPUT', message: 'Reason must be 500 characters or fewer', field: 'reason',
    });
    expect(order(id).status).toBe('ACTIVE');
    mustOk(cancelOrder(db, { orderId: id, version: 0, reason: 'y'.repeat(500) }, ctx));
  });
});

describe('cancelOrder', () => {
  it('cancels IN_PROGRESS: releases reservation, keeps earlier CONSUMEs', () => {
    const id = create();
    advanceTo(id, 1);
    mustOk(start(id));
    mustOk(complete(id));
    // Past printing (consumed powder), now packing with 2 kits reserved.
    const p = create({ quantity: 2 });
    advanceTo(p, 6);
    mustOk(start(p));
    expect(resource('PACK').reserved).toBe(2);
    const consumesBefore = movesOf(p, 'CONSUME');
    const r = cancelOrder(db, { orderId: p, version: order(p).version, reason: 'Customer withdrew' }, ctx);
    expect(r.ok).toBe(true);
    expect(order(p)).toMatchObject({ status: 'CANCELLED' });
    expect(resource('PACK').reserved).toBe(0);
    expect(movesOf(p, 'RELEASE').filter((m) => m.stepId === st.PACK).map((m) => [m.resourceId, m.quantity])).toEqual([[res.PACK, 2]]);
    expect(movesOf(p, 'CONSUME')).toEqual(consumesBefore);
    expect(consumesBefore.length).toBeGreaterThan(0);
    const ev = events(p).at(-1)!;
    expect(ev.type).toBe('CANCELLED');
    expect(ev.payload.reason).toBe('Customer withdrew');
    expect(ev.payload.releasedReservation).toEqual([{ resourceId: res.PACK, quantity: 2 }]);
    // cannot act on a cancelled order
    const again = cancelOrder(db, { orderId: p, version: order(p).version }, ctx);
    expect(!again.ok && again.error.code).toBe('NOT_ACTIVE');
    assertStockReconciles(db);
  });

  it('cancels WAITING without movements', () => {
    const id = create();
    mustOk(cancelOrder(db, { orderId: id, version: 0 }, ctx));
    expect(order(id).status).toBe('CANCELLED');
    expect(movesOf(id)).toHaveLength(0);
    const ev = events(id).at(-1)!;
    expect(ev.type).toBe('CANCELLED');
    expect(ev.payload.releasedReservation).toEqual([]);
    assertStockReconciles(db);
  });
});

describe('optimistic lock and not found', () => {
  it('refuses stale version with exact copy and no side effects', () => {
    const id = create();
    mustOk(start(id));
    const r = startStep(db, { orderId: id, version: 0, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toEqual({ code: 'STALE_VERSION', message: 'This order changed — refreshed.' });
    const c = completeStep(db, { orderId: id, version: 0, actuals: planned(id) }, ctx);
    expect(!c.ok && c.error.code).toBe('STALE_VERSION');
    expect(order(id).stage).toBe('IN_PROGRESS');
    assertStockReconciles(db);
  });

  it('returns NOT_FOUND for unknown order', () => {
    const r = startStep(db, { orderId: 9999, version: 0, labourId: 1 }, ctx);
    expect(!r.ok && r.error).toEqual({ code: 'NOT_FOUND', message: 'Order not found — it may have been reset.' });
    const c = cancelOrder(db, { orderId: 9999, version: 0 }, ctx);
    expect(!c.ok && c.error.code).toBe('NOT_FOUND');
  });
});

// ---------- routes copied from products ----------

/** Station codes of the operations an order started, in order. */
function visited(id: number): string[] {
  const code = new Map(Object.entries(st).map(([c, sid]) => [sid, c]));
  return events(id).filter((e) => e.type === 'STARTED').map((e) => code.get(e.stepId!)!);
}
function runToEnd(id: number) {
  while (order(id).status === 'ACTIVE') {
    mustOk(start(id));
    mustOk(complete(id));
  }
}
function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}

describe('copied route', () => {
  it('runs a KNEE-GUIDE order DESIGN → SLS → QC → CLEAN → PACK and finishes', () => {
    const id = create({ productId: prod['KNEE-GUIDE'], quantity: 2 });
    expect(route(id).map((s) => s.code)).toEqual(['DESIGN', 'SLS', 'QC', 'CLEAN', 'PACK']);
    while (order(id).currentStepId !== st.SLS) { mustOk(start(id)); mustOk(complete(id)); }
    mustOk(start(id));
    expect(movesOf(id, 'RESERVE').map((m) => [m.resourceId, m.quantity])).toEqual([[res.PA12, 0.6]]);
    mustOk(complete(id));
    runToEnd(id);
    expect(order(id)).toMatchObject({ status: 'COMPLETED', currentStepId: null, currentOperationId: null, stage: null });
    expect(visited(id)).toEqual(['DESIGN', 'SLS', 'QC', 'CLEAN', 'PACK']);
    expect(resource('PA12')).toMatchObject({ onHand: 9.4, reserved: 0 });
    expect(resource('TI64')).toMatchObject({ onHand: 10, reserved: 0 });
    assertStockReconciles(db);
  });

  it('never takes an ORBITAL order to CNC', () => {
    const id = create({ productId: prod.ORBITAL });
    runToEnd(id);
    expect(visited(id)).toEqual(['DESIGN', 'PRINT', 'POST', 'QC', 'CLEAN', 'PACK']);
    expect(movesOf(id).some((m) => m.stepId === st.CNC)).toBe(false);
    expect(events(id).some((e) => e.stepId === st.CNC)).toBe(false);
    assertStockReconciles(db);
  });

  it('keeps stepId = station id and stepName = station name, and adds operationId to event payloads', () => {
    const id = create();
    advanceTo(id, 1);
    mustOk(start(id));
    const ev = events(id);
    expect(ev[0]).toMatchObject({ type: 'CREATED', stepId: st.DESIGN, stepName: 'Design Review' });
    expect(ev[0].payload).toMatchObject({
      operationId: opAt(id, 'DESIGN'), productId: prod.CRANIAL, product: 'Cranial plate', productRevision: 1,
    });
    const started = ev.at(-1)!;
    expect(started).toMatchObject({ type: 'STARTED', stepId: st.PRINT, stepName: '3D Printing (SLM)' });
    expect(started.payload).toEqual({
      operationId: opAt(id, 'PRINT'), labourId: expect.any(Number), labourName: expect.any(String), labourRole: 'Technician',
      machineId: expect.any(Number), machineCode: 'SLM-01', machineName: 'Metal printer A',
    });
    expect(movesOf(id, 'RESERVE').every((m) => m.stepId === st.PRINT)).toBe(true);
  });
});

describe('editing a product while orders are in flight', () => {
  it('the order keeps its copied recipe (powder 0.6); a new order gets the new one (1.0)', () => {
    const old = create();
    const cranial = PRODUCTS.find((p) => p.code === 'CRANIAL')!;
    const def = productDefinition(
      { ...cranial, recipe: { PRINT: [['TI64', 1.0], ['ARGON', 2], ['SLM', 6]] } }, res, st,
    );
    expect(must(saveDefinition(db, { id: prod.CRANIAL, revision: 1, definition: def }, ctx))).toEqual({ revision: 2 });

    advanceTo(old, 1);
    mustOk(start(old));
    expect(movesOf(old, 'RESERVE').find((m) => m.resourceId === res.TI64)!.quantity).toBe(0.6);
    expect(planned(old).find((l) => l.resourceId === res.TI64)!.quantity).toBe(0.6);
    mustOk(complete(old));
    expect(movesOf(old, 'CONSUME').find((m) => m.resourceId === res.TI64)!.quantity).toBe(0.6);
    expect(order(old).productRevision).toBe(1);

    const fresh = create();
    expect(order(fresh).productRevision).toBe(2);
    const print = route(fresh).find((s) => s.code === 'PRINT')!;
    expect(print.recipe.find((l) => l.resourceId === res.TI64)!.quantityPerUnit).toBe(1);
    advanceTo(fresh, 1);
    mustOk(start(fresh));
    expect(movesOf(fresh, 'RESERVE').find((m) => m.resourceId === res.TI64)!.quantity).toBe(1);
    assertStockReconciles(db);
  });
});

describe('capacity is per station, across products', () => {
  it('a second product at SLS (capacity 1) gets AT_CAPACITY', () => {
    // A second product whose route starts at SLS.
    const other = must(createProduct(db, { code: 'SLS-JIG', name: 'Drill jig', description: '' }, ctx)).id;
    must(saveDefinition(db, { id: other, revision: 0, definition: {
      operations: [{ sequence: 1, stationId: st.SLS, instructions: '', resources: [{ resourceId: res.SLS, quantityPerUnit: 1 }] }],
      bom: [{ resourceId: res.PA12, quantityPerUnit: 0.1, operationSeq: 1 }],
    } }, ctx));
    const knee = create({ productId: prod['KNEE-GUIDE'] });
    mustOk(start(knee)); mustOk(complete(knee));
    expect(order(knee).currentStepId).toBe(st.SLS);
    mustOk(start(knee));
    const jig = create({ productId: other });
    const r = start(jig);
    expect(!r.ok && r.error).toEqual({ code: 'AT_CAPACITY', message: '3D Printing (SLS polymer) is at capacity (1/1)' });
    expect(movesOf(jig)).toHaveLength(0);
    mustOk(complete(knee));
    mustOk(start(jig));
    assertStockReconciles(db);
  });

  it('counts different products together at 3D Printing (capacity 2)', () => {
    const ids = [create(), create({ productId: prod.ORBITAL }), create({ productId: prod.SPINE })];
    for (const id of ids) advanceTo(id, 1);
    mustOk(start(ids[0])); mustOk(start(ids[1]));
    const r = start(ids[2]);
    expect(!r.ok && r.error.code).toBe('AT_CAPACITY');
  });
});

describe('rework targets come from the order\'s own route', () => {
  it('refuses an operation of another order, and sends a KNEE-GUIDE back to SLS', () => {
    const a = create({ productId: prod['KNEE-GUIDE'] });
    const b = create();
    while (order(a).currentStepId !== st.QC) { mustOk(start(a)); mustOk(complete(a)); }
    mustOk(start(a));
    const foreign = failInspection(db, {
      orderId: a, version: order(a).version, actuals: planned(a), reworkOperationId: opAt(b, 'DESIGN'), reason: 'x',
    }, ctx);
    expect(!foreign.ok && foreign.error).toMatchObject({ code: 'INVALID_REWORK_TARGET', field: 'reworkOperationId' });
    expect(order(a).stage).toBe('IN_PROGRESS');
    mustOk(failInspection(db, {
      orderId: a, version: order(a).version, actuals: planned(a), reworkOperationId: opAt(a, 'SLS'), reason: 'Warped',
    }, ctx));
    expect(order(a)).toMatchObject({ currentStepId: st.SLS, currentOperationId: opAt(a, 'SLS'), reworkCount: 1, stage: 'WAITING' });
    runToEnd(a);
    expect(visited(a)).toEqual(['DESIGN', 'SLS', 'QC', 'SLS', 'QC', 'CLEAN', 'PACK']);
    assertStockReconciles(db);
  });
});

describe('archived station with an order at it', () => {
  it('stays on the board marked archived; its orders can start and complete', () => {
    const id = create({ productId: prod['KNEE-GUIDE'] });
    mustOk(start(id)); mustOk(complete(id));
    must(setStationActive(db, { id: st.SLS, active: false }));
    const col = getBoard(db, ctx.now).find((c) => c.step.id === st.SLS)!;
    expect(col).toMatchObject({ archived: true });
    expect(col.waiting.map((o) => o.id)).toEqual([id]);
    mustOk(start(id)); mustOk(complete(id));
    expect(order(id).currentStepId).toBe(st.QC);
    // Nothing left at the archived station: its column disappears.
    expect(getBoard(db, ctx.now).some((c) => c.step.id === st.SLS)).toBe(false);
    expect(getBoard(db, ctx.now).every((c) => !c.archived)).toBe(true);
  });
});

describe('ordering checks', () => {
  it('refuses a non-orderable product with NOT_ORDERABLE and the exact copy, creating nothing', () => {
    must(setProductActive(db, { id: prod['KNEE-GUIDE'], active: false }, ctx));
    const r = createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, productId: prod['KNEE-GUIDE'] }, ctx);
    expect(!r.ok && r.error).toMatchObject({ code: 'NOT_ORDERABLE', message: 'Knee cutting guide cannot be ordered: it is archived' });
    must(setStationActive(db, { id: st.CNC, active: false }));
    const r2 = createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, productId: prod.SPINE }, ctx);
    expect(!r2.ok && r2.error).toMatchObject({ code: 'NOT_ORDERABLE', message: 'Spinal cage cannot be ordered: station CNC Finishing is archived' });
    const empty = must(createProduct(db, { code: 'EMPTY', name: 'Blank', description: '' }, ctx)).id;
    const r3 = createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, productId: empty }, ctx);
    expect(!r3.ok && r3.error).toMatchObject({ code: 'NOT_ORDERABLE', message: 'Blank cannot be ordered: it has no SOP operations' });
    expect(db.select().from(orders).all()).toHaveLength(0);
    expect(create({ productId: prod.ORBITAL })).toBeGreaterThan(0);
  });
});

describe('deleting master data that history points to', () => {
  const stationRefs = (id: number) => isStationUsed(db, id);

  it('a station referenced only by historical movements or events is IN_USE', () => {
    const a = must(createStation(db, { code: 'OLD-A', name: 'Old A', capacity: 1, isInspection: false, description: '' })).id;
    const b = must(createStation(db, { code: 'OLD-B', name: 'Old B', capacity: 1, isInspection: false, description: '' })).id;
    const c = must(createStation(db, { code: 'SPARE', name: 'Spare', capacity: 1, isInspection: false, description: '' })).id;
    db.insert(stockMovements).values({
      resourceId: res.TI64, orderId: 1, orderCode: 'ORD-0001', stepId: a, type: 'ADJUST', quantity: 0, at: ctx.now.toISOString(),
    }).run();
    db.transaction((tx) => record(tx, [{
      orderId: 1, orderCode: 'ORD-0001', type: 'STARTED', stepId: b, stepName: 'Old B', actor: null, at: ctx.now.toISOString(),
    }]));
    expect([stationRefs(a), stationRefs(b), stationRefs(c)]).toEqual([true, true, false]);
    expect(deleteStation(db, { id: a }, stationRefs)).toEqual({ ok: false, error: { code: 'IN_USE', message: 'Old A is in use — archive it instead.' } });
    expect(deleteStation(db, { id: b }, stationRefs)).toMatchObject({ ok: false, error: { code: 'IN_USE' } });
    expect(deleteStation(db, { id: c }, stationRefs).ok).toBe(true);
  });

  it('a station left only on an order\'s copied route (or current step) is IN_USE', () => {
    const tmp = must(createStation(db, { code: 'TMP', name: 'Temporary', capacity: 1, isInspection: false, description: '' })).id;
    const p = must(createProduct(db, { code: 'TMP-P', name: 'Temp product', description: '' }, ctx)).id;
    const op = (stationId: number, sequence: number) => ({ sequence, stationId, instructions: '', resources: [] });
    const bom = [{ resourceId: res.PACK, quantityPerUnit: 1, operationSeq: 1 }];
    must(saveDefinition(db, { id: p, revision: 0, definition: { operations: [op(st.DESIGN, 1), op(tmp, 2)], bom } }, ctx));
    const id = create({ productId: p });
    // The product no longer uses the station; the order's copy still does.
    must(saveDefinition(db, { id: p, revision: 1, definition: { operations: [op(st.DESIGN, 1)], bom } }, ctx));
    expect(isStationUsed(db, tmp)).toBe(true);
    expect(deleteStation(db, { id: tmp }, stationRefs)).toMatchObject({ ok: false, error: { code: 'IN_USE' } });
    expect(order(id).currentStepId).toBe(st.DESIGN);
    expect(isStationUsed(db, st.DESIGN)).toBe(true);
  });

  it('a product with an order is IN_USE; one without orders deletes', () => {
    create({ productId: prod.TALUS });
    expect(isProductUsed(db, prod.TALUS)).toBe(true);
    expect(isProductUsed(db, prod.ORBITAL)).toBe(false);
    const productRefs = (pid: number) => isProductUsed(db, pid);
    expect(deleteProduct(db, { id: prod.TALUS }, productRefs))
      .toEqual({ ok: false, error: { code: 'IN_USE', message: 'Talus replacement is in use — archive it instead.' } });
    expect(getProductByCode(db, 'TALUS')!.operations).toHaveLength(7);
    expect(deleteProduct(db, { id: prod.ORBITAL }, productRefs).ok).toBe(true);
    expect(getProductByCode(db, 'ORBITAL')).toBeNull();
  });

  it('a resource only on an order\'s copied lines is IN_USE', () => {
    const glue = must(createResource(db, {
      code: 'GLUE', name: 'Bone glue', kind: 'MATERIAL', uomId: db.select().from(resources).get()!.uomId,
      description: '', lowStockThreshold: null,
    })).id;
    const p = must(createProduct(db, { code: 'GLUED', name: 'Glued part', description: '' }, ctx)).id;
    const def = (bom: { resourceId: number; quantityPerUnit: number; operationSeq: number }[]) => ({
      operations: [{ sequence: 1, stationId: st.DESIGN, instructions: '', resources: [] }], bom,
    });
    must(saveDefinition(db, { id: p, revision: 0, definition: def([{ resourceId: glue, quantityPerUnit: 1, operationSeq: 1 }]) }, ctx));
    mustOk(createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, productId: p, acceptShortage: true }, ctx)); // no glue in stock yet
    // The product switches to another material; only the order's copy still names the glue.
    must(saveDefinition(db, { id: p, revision: 1, definition: def([{ resourceId: res.PACK, quantityPerUnit: 1, operationSeq: 1 }]) }, ctx));
    expect(catalogUsesResource(db, glue)).toBe(false);
    expect(isResourceUsed(db, glue)).toBe(true);
    const r = deleteResource(db, { id: glue }, (rid) => catalogUsesResource(db, rid) || isResourceUsed(db, rid));
    expect(r).toEqual({ ok: false, error: { code: 'IN_USE', message: 'Bone glue is in use — archive it instead.' } });
  });
});

describe('a created but never started order', () => {
  it('still pins a machine on its route: the composed resource callback says IN_USE', () => {
    const id = create();
    expect(movesOf(id)).toHaveLength(0);
    const machine = db.select({ rid: resources.id }).from(orderOperationLines)
      .innerJoin(resources, eq(resources.id, orderOperationLines.resourceId))
      .where(eq(resources.kind, 'MACHINE')).get()!.rid;
    const refs = (rid: number) => catalogUsesResource(db, rid) || isResourceUsed(db, rid);
    const out = deleteResource(db, { id: machine }, refs);
    expect(!out.ok && out.error.code).toBe('IN_USE');
    expect(db.select().from(resources).where(eq(resources.id, machine)).get()).toBeDefined();
  });
});

it('order events table keeps no rows from refused commands', () => {
  const before = db.select().from(orderEvents).all().length;
  createOrder(db, { customerId: CUSTOMER_ID, ...baseInput, productId: 'nope' }, ctx);
  expect(db.select().from(orderEvents).all()).toHaveLength(before);
});

describe('master data archived while an order is on the line (ADR-22)', () => {
  it('a waiting order still starts and completes when its product, material and machine are archived', () => {
    const id = create();
    advanceTo(id, 1); // waiting at 3D Printing, which needs TI64, ARGON and the SLM printer
    must(setProductActive(db, { id: prod.CRANIAL, active: false }));
    must(setResourceActive(db, { id: res.TI64, active: false }));
    must(setResourceActive(db, { id: res.SLM, active: false }));
    mustOk(start(id));
    expect(movesOf(id, 'RESERVE').some((m) => m.resourceId === res.TI64)).toBe(true);
    mustOk(complete(id));
    expect(movesOf(id, 'CONSUME').some((m) => m.resourceId === res.TI64)).toBe(true);
    expect(order(id).currentStepId).toBe(st.POST);
    assertStockReconciles(db);
    // ...while a new order for the archived product is refused.
    const r = createOrder(db, baseInput, ctx);
    expect(!r.ok && r.error.code).toBe('NOT_ORDERABLE');
  });

  it('an in-progress order completes against a material archived after it started', () => {
    const id = create();
    advanceTo(id, 1);
    mustOk(start(id));
    must(setResourceActive(db, { id: res.TI64, active: false }));
    mustOk(complete(id));
    expect(resource('TI64').reserved).toBe(0);
    assertStockReconciles(db);
  });
});

describe('material shortage on create (ADR-25)', () => {
  // Stock: TI64 10 kg. CRANIAL uses 0.6 kg of TI64 per unit, so 20 units need 12 kg.
  const input = () => ({ ...baseInput, quantity: 20 });
  const cardOf = (id: number) => listOrders(db, {}, ctx.now).find((o) => o.id === id)!;
  const restock = (code: string, quantity: number) => runCommand(db, (tx) => receive(tx, [{ resourceId: res[code], quantity, lot: null }],
    { receiptId: 1, receiptCode: 'PR-0001', actor: 'alice', at: ctx.now.toISOString() }));

  it('refuses with every short material listed, creating nothing', () => {
    const r = createOrder(db, input(), ctx);
    expect(!r.ok && r.error).toEqual({
      code: 'MATERIAL_SHORT', message: 'Not enough material for this order: Ti-6Al-4V powder needs 12 kg at 3D Printing (SLM), 10 kg available.',
    });
    expect(db.select().from(orders).all()).toHaveLength(0);
    expect(checkOrderMaterials(db, prod.CRANIAL, 20)).toEqual([
      { resourceId: res.TI64, name: 'Ti-6Al-4V powder', unit: 'kg', need: 12, available: 10, steps: ['3D Printing (SLM)'] },
    ]);
    expect(checkOrderMaterials(db, prod.CRANIAL, 1)).toEqual([]);
  });

  it('creates it when the user accepts, marked out of stock, and says so in the timeline', () => {
    const id = mustOk(createOrder(db, { customerId: CUSTOMER_ID, ...input(), acceptShortage: true }, ctx)).id;
    expect(cardOf(id).shortages).toEqual([{ resourceId: res.TI64, name: 'Ti-6Al-4V powder', unit: 'kg', need: 12, available: 10, steps: ['3D Printing (SLM)'] }]);
    expect(listOrders(db, { short: true }, ctx.now).map((o) => o.id)).toEqual([id]);
    const created = events(id)[0];
    expect(created.payload).toMatchObject({ materialShort: true });
    expect(describeEvent(created, undefined).text).toBe('Created while short of material');
  });

  it('an order with enough material is not flagged, and its timeline just says Created', () => {
    const id = create();
    expect(cardOf(id).shortages).toEqual([]);
    expect(describeEvent(events(id)[0], undefined).text).toBe('Created');
  });

  it('clears by itself when stock arrives, and comes back when other work uses it up', () => {
    const id = mustOk(createOrder(db, { customerId: CUSTOMER_ID, ...input(), acceptShortage: true }, ctx)).id;
    mustOk(restock('TI64', 2));
    expect(cardOf(id).shortages).toEqual([]);
    expect(listOrders(db, { short: false }, ctx.now).map((o) => o.id)).toContain(id);
    // Another order reserves powder: this one is short again.
    const other = create();
    advanceTo(other, 1);
    mustOk(start(other));
    expect(cardOf(id).shortages.map((x) => x.name)).toEqual(['Ti-6Al-4V powder']);
  });

  it('counts only what is still to come: material already reserved by the current step is not needed again', () => {
    const id = create({ quantity: 10 }); // 6 kg of 10: fine
    advanceTo(id, 1);
    mustOk(start(id)); // reserves 6 kg; available is now 4, but nothing more is needed for powder
    expect(cardOf(id).shortages).toEqual([]);
    mustOk(cancelOrder(db, { orderId: id, version: order(id).version, reason: 'x' }, ctx));
    expect(cardOf(id).shortages).toEqual([]); // inactive orders are never flagged
  });
});
