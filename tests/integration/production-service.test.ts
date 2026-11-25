import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { assertStockReconciles, createTestDb } from '../helpers/db';
import { seedWorkflow } from '../helpers/fixtures';
import { orders, resources, stockMovements } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Line } from '@/modules/inventory';
import { timeline as orderTimeline } from '@/modules/traceability';
import {
  cancelOrder, completeStep, createOrder, failInspection, startStep, type StepDef,
} from '@/modules/production';

let db: Db;
let steps: StepDef[];
let res: Record<string, number>;
const ctx = { actor: 'alice', now: new Date('2026-03-10T10:00:00.000Z') };

const baseInput = {
  product: 'Hip implant', caseRef: 'C-1', quantity: 1, priority: 'NORMAL', dueDate: '2026-03-20',
};

beforeEach(() => {
  db = createTestDb();
  ({ steps, res } = seedWorkflow(db));
});

const order = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const resource = (code: string) => db.select().from(resources).where(eq(resources.id, res[code])).get()!;
const movesOf = (orderId: number, type?: string) =>
  db.select().from(stockMovements)
    .where(type ? and(eq(stockMovements.orderId, orderId), eq(stockMovements.type, type)) : eq(stockMovements.orderId, orderId))
    .all();
const events = (id: number) => orderTimeline(db, id);

function create(over: Partial<typeof baseInput> = {}): number {
  const r = createOrder(db, { ...baseInput, ...over }, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.value.id;
}

/** Planned lines of the order's current step. */
function planned(id: number): Line[] {
  const o = order(id);
  const step = steps.find((s) => s.id === o.currentStepId)!;
  return step.recipe.map((l) => ({ resourceId: l.resourceId, quantity: l.quantityPerUnit * o.quantity }));
}

function start(id: number) {
  return startStep(db, { orderId: id, version: order(id).version }, ctx);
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
      product: 'Hip implant', createdAt: '2026-03-10T10:00:00.000Z',
    });
    const ev = events(v.id);
    expect(ev.map((e) => e.type)).toEqual(['CREATED']);
    expect(ev[0]).toMatchObject({ orderCode: 'ORD-0001', actor: 'alice', at: '2026-03-10T10:00:00.000Z' });
    expect(mustOk(createOrder(db, baseInput, ctx)).code).toBe('ORD-0002');
    assertStockReconciles(db);
  });

  it('accepts form strings for quantity and trims product', () => {
    const v = mustOk(createOrder(db, { ...baseInput, quantity: '3', product: '  Knee  ' }, ctx));
    expect(order(v.id)).toMatchObject({ quantity: 3, product: 'Knee' });
  });

  it.each([
    ['quantity', 0], ['quantity', -1], ['quantity', 1.5], ['quantity', 'abc'], ['quantity', '1.5'],
    ['quantity', ''], ['quantity', 101], ['product', ''], ['product', '   '], ['product', 'x'.repeat(81)],
    ['caseRef', 'x'.repeat(41)], ['priority', 'HIGH'], ['dueDate', '2026-02-30'], ['dueDate', '2026-3-1'],
  ])('rejects %s = %j with INVALID_INPUT and no order row', (field, value) => {
    const r = createOrder(db, { ...baseInput, [field]: value }, ctx);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('INVALID_INPUT');
    expect(!r.ok && r.error.field).toBe(field);
    expect(!r.ok && r.error.message.length).toBeGreaterThan(0);
    expect(db.select().from(orders).all()).toHaveLength(0);
    assertStockReconciles(db);
  });

  it('allows past due dates', () => {
    expect(createOrder(db, { ...baseInput, dueDate: '2020-01-01' }, ctx).ok).toBe(true);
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
    expect((done.payload.lines as unknown[]).length).toBe(4);
    // machine/labour consumption recorded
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
      { resourceId: res.SLM, quantity: 6 }, { resourceId: res.TECH, quantity: 0.5 },
    ]));
    expect(resource('TI64').onHand).toBe(1.1);
    const big = create({ quantity: 4 });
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
      reworkStepId: steps[1].id, reason: 'Porosity',
    }, ctx);
    expect(r.ok).toBe(true);
    expect(order(id)).toMatchObject({ currentStepId: steps[1].id, stage: 'WAITING', reworkCount: 1, status: 'ACTIVE' });
    const qcConsumes = movesOf(id, 'CONSUME').filter((m) => m.stepId === steps[4].id);
    expect(qcConsumes.map((m) => m.resourceId).sort()).toEqual([res.CMM, res.QA].sort());
    const ev = events(id);
    expect(ev.slice(-2).map((e) => e.type)).toEqual(['INSPECTION_FAILED', 'REWORK_SENT']);
    expect(ev.at(-2)!.payload.reason).toBe('Porosity');
    expect((ev.at(-2)!.payload.lines as unknown[]).length).toBe(2);
    expect(ev.at(-1)!.payload).toEqual({ toStepId: steps[1].id, toStepName: '3D Printing (SLM)' });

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
      orderId: id, version: order(id).version, actuals: planned(id), reworkStepId: steps[0].id, reason: 'x',
    }, ctx);
    expect(!r.ok && r.error.code).toBe('NOT_INSPECTION');
    const q = create();
    advanceTo(q, 4);
    mustOk(start(q));
    const r2 = failInspection(db, {
      orderId: q, version: order(q).version, actuals: planned(q), reworkStepId: steps[5].id, reason: 'x',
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
      orderId: id, version: before.version, actuals: planned(id), reworkStepId: steps[1].id, reason: 'x'.repeat(501),
    }, ctx);
    expect(!r.ok && r.error).toEqual({
      code: 'INVALID_INPUT', message: 'Reason must be 500 characters or fewer', field: 'reason',
    });
    expect(order(id)).toEqual(before);
    const okR = failInspection(db, {
      orderId: id, version: before.version, actuals: planned(id), reworkStepId: steps[1].id, reason: 'x'.repeat(500),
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
    const p = create({ quantity: 2 });
    advanceTo(p, 1);
    mustOk(start(p));
    expect(resource('TI64').reserved).toBe(1.2);
    const consumesBefore = movesOf(p, 'CONSUME');
    const r = cancelOrder(db, { orderId: p, version: order(p).version, reason: 'Customer withdrew' }, ctx);
    expect(r.ok).toBe(true);
    expect(order(p)).toMatchObject({ status: 'CANCELLED' });
    expect(resource('TI64').reserved).toBe(0);
    expect(movesOf(p, 'RELEASE').map((m) => [m.resourceId, m.quantity]).sort()).toEqual(
      [[res.TI64, 1.2], [res.ARGON, 4]].sort(),
    );
    expect(movesOf(p, 'CONSUME')).toEqual(consumesBefore);
    expect(consumesBefore.length).toBeGreaterThan(0);
    const ev = events(p).at(-1)!;
    expect(ev.type).toBe('CANCELLED');
    expect(ev.payload.reason).toBe('Customer withdrew');
    expect(ev.payload.releasedReservation).toEqual(expect.arrayContaining([{ resourceId: res.TI64, quantity: 1.2 }]));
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
    const r = startStep(db, { orderId: id, version: 0 }, ctx);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toEqual({ code: 'STALE_VERSION', message: 'This order changed — refreshed.' });
    const c = completeStep(db, { orderId: id, version: 0, actuals: planned(id) }, ctx);
    expect(!c.ok && c.error.code).toBe('STALE_VERSION');
    expect(order(id).stage).toBe('IN_PROGRESS');
    assertStockReconciles(db);
  });

  it('returns NOT_FOUND for unknown order', () => {
    const r = startStep(db, { orderId: 9999, version: 0 }, ctx);
    expect(!r.ok && r.error).toEqual({ code: 'NOT_FOUND', message: 'Order not found — it may have been reset.' });
    const c = cancelOrder(db, { orderId: 9999, version: 0 }, ctx);
    expect(!c.ok && c.error.code).toBe('NOT_FOUND');
  });
});
