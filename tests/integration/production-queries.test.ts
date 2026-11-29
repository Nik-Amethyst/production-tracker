import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../helpers/db';
import { freeLabourFor, freeMachineFor, CUSTOMER_ID, seedWorkflow } from '../helpers/fixtures';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { setStationActive } from '@/modules/catalog';
import {
  cancelOrder, completeStep, createOrder, failInspection, getBoard, getKpis, getOrderByCode,
  getOrderProgress, getOrderRoute, getWip, listOrders, startStep, type StepDef,
} from '@/modules/production';

let db: Db;
let steps: StepDef[];
let prod: Record<string, number>;
let origTz: string | undefined;
const ctx = { actor: 'alice', now: new Date('2026-11-20T10:00:00.000Z') };
const now = new Date(2026, 10, 25, 15, 0);

beforeEach(() => {
  origTz = process.env.TZ; process.env.TZ = 'Asia/Bangkok';
  db = createTestDb();
  ({ steps, prod } = seedWorkflow(db));
});
afterEach(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

function create(over: Record<string, unknown> = {}) {
  const r = createOrder(db, { customerId: CUSTOMER_ID,
    productId: prod.CRANIAL, caseRef: 'C-1', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-20', ...over,
  }, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
const ver = (id: number) => listOrders(db, {}, now).find((o) => o.id === id)!.version;
function start(id: number) {
  const r = startStep(db, { orderId: id, version: ver(id), labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx);
  if (!r.ok) throw new Error(r.error.message);
}
function complete(id: number) {
  const o = listOrders(db, {}, now).find((x) => x.id === id)!;
  const step = o.operation!;
  const r = completeStep(db, {
    orderId: id, version: o.version,
    actuals: step.recipe.map((l) => ({ resourceId: l.resourceId, quantity: l.quantityPerUnit })),
  }, ctx);
  if (!r.ok) throw new Error(r.error.message);
}

describe('getBoard', () => {
  it('has a column per active station in sortOrder with orders in the right column and stage', () => {
    const a = create();
    const b = create();
    start(a.id);
    const board = getBoard(db, now);
    expect(board.map((c) => c.step.code)).toEqual(['DESIGN', 'PRINT', 'SLS', 'POST', 'CNC', 'QC', 'CLEAN', 'PACK']);
    expect(board.every((c) => c.archived === false)).toBe(true);
    expect(board[0].inProgress.map((o) => o.code)).toEqual([a.code]);
    expect(board[0].waiting.map((o) => o.code)).toEqual([b.code]);
    expect(board[0].step.description).toBe('');
    expect(board[0].atCapacity).toBe(false);
  });

  it('gives each card its current operation (with the copied recipe) and its route', () => {
    const k = create({ productId: prod['KNEE-GUIDE'] });
    start(k.id); complete(k.id);
    const card = getBoard(db, now).find((c) => c.step.code === 'SLS')!.waiting[0];
    expect(card).toMatchObject({ id: k.id, stepName: '3D Printing (SLS polymer)', productRevision: 1 });
    expect(card.operation).toMatchObject({ code: 'SLS', sequence: 2, capacity: 1, isInspection: false });
    expect(card.operation!.recipe).toHaveLength(2);
    expect(card.route.map((r) => [r.name, r.sequence])).toEqual([
      ['Design Review', 1], ['3D Printing (SLS polymer)', 2], ['Quality Inspection', 3],
      ['Cleaning & Sterilisation', 4], ['Packaging & Release', 5],
    ]);
    expect(card.route[1].id).toBe(card.operation!.id);
  });

  it('atCapacity when in-progress equals capacity; excludes non-active orders', () => {
    const ids = [create(), create(), create()].map((o) => o.id);
    ids.forEach(start);
    expect(getBoard(db, now)[0].atCapacity).toBe(true);
    const x = create();
    cancelOrder(db, { orderId: x.id, version: ver(x.id) }, ctx);
    expect(getBoard(db, now)[0].waiting).toHaveLength(0);
  });

  it('sorts URGENT first within a column', () => {
    const n = create({ dueDate: '2026-12-01' });
    const u = create({ priority: 'URGENT', dueDate: '2026-12-30' });
    expect(getBoard(db, now)[0].waiting.map((o) => o.code)).toEqual([u.code, n.code]);
  });
});

describe('getOrderByCode / getOrderProgress', () => {
  it('finds case-insensitively and returns null when missing', () => {
    const a = create();
    expect(getOrderByCode(db, a.code.toLowerCase(), now)?.id).toBe(a.id);
    expect(getOrderByCode(db, 'ORD-9999', now)).toBeNull();
  });

  it('flags late and at-risk on cards', () => {
    const l = create({ dueDate: '2026-11-24' });
    const r = create({ dueDate: '2026-11-27' });
    expect(getOrderByCode(db, l.code, now)).toMatchObject({ late: true, atRisk: false, stepName: 'Design Review' });
    expect(getOrderByCode(db, r.code, now)).toMatchObject({ late: false, atRisk: true });
  });

  it('shows rework visits of 2 at printing', () => {
    const a = create();
    for (let i = 0; i < 4; i++) { start(a.id); complete(a.id); }
    start(a.id);
    const o = listOrders(db, {}, now).find((x) => x.id === a.id)!;
    const qc = o.operation!;
    expect(qc.code).toBe('QC');
    const f = failInspection(db, {
      orderId: a.id, version: o.version, reworkOperationId: o.route[1].id, reason: 'bad',
      actuals: qc.recipe.map((l) => ({ resourceId: l.resourceId, quantity: l.quantityPerUnit })),
    }, ctx);
    expect(f.ok).toBe(true);
    const p = getOrderProgress(db, a.id);
    expect(p.map((x) => x.state)).toEqual(['done', 'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(p[1].visits).toBe(1);
    start(a.id);
    expect(getOrderProgress(db, a.id)[1].visits).toBe(2);
  });

  it('follows the order\'s own route, with instructions', () => {
    const o = create({ productId: prod.ORBITAL });
    const p = getOrderProgress(db, o.id);
    expect(p.map((x) => x.step.code)).toEqual(['DESIGN', 'PRINT', 'POST', 'QC', 'CLEAN', 'PACK']);
    expect(p.map((x) => x.state)).toEqual(['current', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(p[0].step.instructions).toBe('Engineer reviews the patient-specific design against the CT data.');
    expect(getOrderProgress(db, 9999)).toEqual([]);
  });

  it('marks all steps done for a completed order', () => {
    const a = create();
    for (let i = 0; i < 7; i++) { start(a.id); complete(a.id); }
    expect(getOrderProgress(db, a.id).every((p) => p.state === 'done')).toBe(true);
    expect(getOrderByCode(db, a.code, now)).toMatchObject({ status: 'COMPLETED', stepId: null, stepName: null, operation: null });
  });
});

describe('listOrders', () => {
  it('finds by code, product, case ref case-insensitively; newest first', () => {
    const a = create({ productId: prod['KNEE-GUIDE'] });
    const b = create({ caseRef: 'ZED-7' });
    expect(listOrders(db, { q: 'ord-0002' }, now).map((o) => o.id)).toEqual([b.id]);
    expect(listOrders(db, { q: 'knee' }, now).map((o) => o.id)).toEqual([a.id]);
    expect(listOrders(db, { q: 'zed' }, now).map((o) => o.id)).toEqual([b.id]);
    expect(listOrders(db, {}, now).map((o) => o.id)).toEqual([b.id, a.id]);
  });

  it('combines filters with AND', () => {
    const a = create({ priority: 'URGENT', dueDate: '2026-11-01' });
    create({ dueDate: '2026-11-01' });
    const c = create({ priority: 'URGENT' });
    cancelOrder(db, { orderId: c.id, version: ver(c.id) }, ctx);
    expect(listOrders(db, { priority: 'URGENT', late: true }, now).map((o) => o.id)).toEqual([a.id]);
    expect(listOrders(db, { status: 'CANCELLED' }, now).map((o) => o.id)).toEqual([c.id]);
    expect(listOrders(db, { stepId: steps[0].id, status: 'ACTIVE' }, now)).toHaveLength(2);
  });

  it('atRisk keeps only at-risk orders and matches the KPI count', () => {
    create({ dueDate: '2026-11-26' });
    create({ dueDate: '2027-06-01' });
    const risky = listOrders(db, { atRisk: true }, now);
    expect(risky.length).toBe(getKpis(db, now).atRisk);
    expect(risky.every((o) => o.atRisk)).toBe(true);
    expect(listOrders(db, {}, now).length).toBe(2);
  });
});

describe('workflow, kpis, wip', () => {
  it('returns an order\'s route with its copied recipes', () => {
    const a = create();
    const r = getOrderRoute(db, a.id);
    expect(r).toHaveLength(7);
    expect(r.map((s) => s.stationId)).toEqual(steps.map((s) => s.id));
    expect(r[1].recipe).toHaveLength(3);
    expect(r[1].recipe).toEqual(expect.arrayContaining(steps[1].recipe));
    expect(getOrderRoute(db, 9999)).toEqual([]);
  });

  it('counts KPIs', () => {
    create({ dueDate: '2026-11-24' });
    const b = create();
    const c = create();
    cancelOrder(db, { orderId: b.id, version: ver(b.id) }, ctx);
    for (let i = 0; i < 7; i++) { start(c.id); complete(c.id); }
    expect(getKpis(db, now)).toEqual({ active: 1, completed: 1, cancelled: 1, late: 1, atRisk: 0 });
  });

  it('marks exactly one bottleneck', () => {
    const ids = [create(), create(), create(), create()].map((o) => o.id);
    ids.slice(0, 3).forEach(start);
    const wip = getWip(db);
    expect(wip).toHaveLength(8);
    expect(wip.filter((w) => w.isBottleneck)).toHaveLength(1);
    expect(wip[0]).toMatchObject({ waiting: 1, inProgress: 3, isBottleneck: true });
  });

  it('groups WIP by station across products, keeping an archived station while it holds orders', () => {
    const k = create({ productId: prod['KNEE-GUIDE'] });
    const c = create();
    start(k.id); complete(k.id); start(c.id); complete(c.id);
    const row = (name: string) => getWip(db).find((w) => w.stepName === name);
    expect(row('3D Printing (SLS polymer)')).toMatchObject({ waiting: 1, inProgress: 0, capacity: 1 });
    expect(row('3D Printing (SLM)')).toMatchObject({ waiting: 1, inProgress: 0 });
    const slsId = getBoard(db, now).find((col) => col.step.code === 'SLS')!.step.id;
    must(setStationActive(db, { id: slsId, active: false }));
    expect(row('3D Printing (SLS polymer)')).toMatchObject({ waiting: 1 });
    cancelOrder(db, { orderId: k.id, version: ver(k.id) }, ctx);
    expect(row('3D Printing (SLS polymer)')).toBeUndefined();
    expect(getWip(db)).toHaveLength(7);
  });

  it('has no bottleneck when nothing is waiting', () => {
    expect(getWip(db).some((w) => w.isBottleneck)).toBe(false);
  });
});
