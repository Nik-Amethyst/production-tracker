import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { CUSTOMER_ID, freeLabourFor, freeMachineFor, seedWorkflow } from '../helpers/fixtures';
import { orders, stations } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import {
  approveStep, cancelOrder, completeStep, createOrder, getBoard, getOrderRoute, getWip, requestChanges, startStep,
} from '@/modules/production';
import { eventsOfType } from '@/modules/traceability';

/** The customer approves a step's work before the order moves on (ADR-43). */
const now = new Date('2026-11-30T05:00:00.000Z');
const ctx = { actor: 'Dr. Mali', now };
let db: Db;
let prod: Record<string, number>;
beforeEach(() => {
  db = createTestDb();
  ({ prod } = seedWorkflow(db));
  // Design Review asks the customer, as in the demo data.
  db.update(stations).set({ needsApproval: true }).where(eq(stations.code, 'DESIGN')).run();
});

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);
const row = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const create = () => must(createOrder(db, {
  productId: prod.CRANIAL, customerId: CUSTOMER_ID, caseRef: 'C-1', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-20', acceptShortage: true,
}, ctx)).id;
function runStep(id: number) {
  must(startStep(db, { orderId: id, version: row(id).version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx));
  const o = row(id);
  const actuals = getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
    .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
  return completeStep(db, { orderId: id, version: o.version, actuals }, ctx);
}
const opName = (id: number) => getOrderRoute(db, id).find((s) => s.id === row(id).currentOperationId)!.name;

describe('completing a step the customer approves', () => {
  it('holds the order at that step, waiting for approval, and says so', () => {
    const id = create();
    expect(must(runStep(id))).toMatchObject({ finished: false, awaitingApproval: true });
    expect(row(id)).toMatchObject({ stage: 'APPROVAL', labourId: null, machineId: null });
    expect(opName(id)).toBe('Design Review');
    expect(eventsOfType(db, id, 'APPROVAL_REQUESTED')).toHaveLength(1);
    // It stays on the board in its own list, not among the orders waiting to start, and nothing can start it.
    const col = getBoard(db, now).find((c) => c.step.code === 'DESIGN')!;
    expect(col.approval.map((o) => o.id)).toEqual([id]);
    expect(col.waiting.map((o) => o.id)).not.toContain(id);
    expect(fail(startStep(db, { orderId: id, version: row(id).version, labourId: freeLabourFor(db, id) }, ctx)).code).toBe('WRONG_STAGE');
    // The staff WIP chart names it apart, as the board does: not waiting in the queue, not load.
    const design = getWip(db).find((w) => w.stepName === 'Design Review')!;
    expect(design).toMatchObject({ waiting: 0, inProgress: 0, awaitingApproval: 1, isBottleneck: false });
  });

  it('an order without a customer (made before customers) has nobody to ask, so it moves on', () => {
    const id = create();
    db.update(orders).set({ customerId: null }).where(eq(orders.id, id)).run();
    must(runStep(id));
    expect(row(id).stage).toBe('WAITING');
    expect(opName(id)).not.toBe('Design Review');
  });

  it('only operations copied with the flag ask: switching it off later does not change an order', () => {
    const id = create();
    db.update(stations).set({ needsApproval: false }).where(eq(stations.code, 'DESIGN')).run();
    must(runStep(id));
    expect(row(id).stage).toBe('APPROVAL');
  });
});

describe('approve', () => {
  it('moves the order to its next step, waiting, with who approved on the timeline', () => {
    const id = create();
    must(runStep(id));
    expect(must(approveStep(db, { orderId: id, version: row(id).version }, ctx))).toEqual({ code: row(id).code, step: 'Design Review' });
    expect(row(id).stage).toBe('WAITING');
    expect(opName(id)).toBe('3D Printing (SLM)');
    const e = eventsOfType(db, id, 'APPROVED')[0];
    expect(e).toMatchObject({ actor: 'Dr. Mali', stepName: 'Design Review' });
    expect(e.payload).toMatchObject({ onBehalf: false });
  });

  it('staff recording it need a note saying how the customer approved', () => {
    const id = create();
    must(runStep(id));
    const v = row(id).version;
    expect(fail(approveStep(db, { orderId: id, version: v, onBehalf: true }, ctx))).toMatchObject({ code: 'INVALID_INPUT', field: 'note' });
    must(approveStep(db, { orderId: id, version: v, onBehalf: true, note: 'Email, 30 Nov' }, { ...ctx, actor: 'Ploy' }));
    expect(eventsOfType(db, id, 'APPROVED')[0].payload).toMatchObject({ onBehalf: true, note: 'Email, 30 Nov' });
  });

  it('is refused when nothing waits for approval, or the page was stale', () => {
    const id = create();
    expect(fail(approveStep(db, { orderId: id, version: row(id).version }, ctx)).code).toBe('WRONG_STAGE');
    must(runStep(id));
    expect(fail(approveStep(db, { orderId: id, version: row(id).version - 1 }, ctx)).code).toBe('STALE_VERSION');
  });
});

describe('request changes', () => {
  it('sends the order back to the same step, waiting, counted as rework, with the reason', () => {
    const id = create();
    must(runStep(id));
    expect(fail(requestChanges(db, { orderId: id, version: row(id).version, reason: '  ' }, ctx))).toMatchObject({ field: 'reason' });
    must(requestChanges(db, { orderId: id, version: row(id).version, reason: 'Move the screw holes 2 mm' }, ctx));
    expect(row(id)).toMatchObject({ stage: 'WAITING', reworkCount: 1 });
    expect(opName(id)).toBe('Design Review');
    expect(eventsOfType(db, id, 'CHANGES_REQUESTED')[0].payload).toMatchObject({ reason: 'Move the screw holes 2 mm' });
    // Done again, it asks again.
    must(runStep(id));
    expect(row(id).stage).toBe('APPROVAL');
  });

  it('a held order can still be cancelled', () => {
    const id = create();
    must(runStep(id));
    must(cancelOrder(db, { orderId: id, version: row(id).version, reason: 'Surgery postponed' }, ctx));
    expect(row(id).status).toBe('CANCELLED');
    expect(fail(approveStep(db, { orderId: id, version: row(id).version }, ctx)).code).toBe('NOT_ACTIVE');
  });
});
