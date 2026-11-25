import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../helpers/db';
import { seedWorkflow } from '../helpers/fixtures';
import type { Db } from '@/shared/db/client';
import {
  cancelOrder, completeStep, createOrder, failInspection, getBoard, getKpis, getOrderByCode,
  getOrderProgress, getStepRecipe, getWip, getWorkflow, listOrders, startStep, type StepDef,
} from '@/modules/production';

let db: Db;
let steps: StepDef[];
let origTz: string | undefined;
const ctx = { actor: 'alice', now: new Date('2026-11-20T10:00:00.000Z') };
const now = new Date(2026, 10, 25, 15, 0);

beforeEach(() => {
  origTz = process.env.TZ; process.env.TZ = 'Asia/Bangkok';
  db = createTestDb();
  ({ steps } = seedWorkflow(db));
});
afterEach(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

function create(over: Record<string, unknown> = {}) {
  const r = createOrder(db, {
    product: 'Hip implant', caseRef: 'C-1', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-20', ...over,
  }, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
const ver = (id: number) => listOrders(db, {}, now).find((o) => o.id === id)!.version;
function start(id: number) {
  const r = startStep(db, { orderId: id, version: ver(id) }, ctx);
  if (!r.ok) throw new Error(r.error.message);
}
function complete(id: number) {
  const o = listOrders(db, {}, now).find((x) => x.id === id)!;
  const step = steps.find((s) => s.id === o.stepId)!;
  const r = completeStep(db, {
    orderId: id, version: o.version,
    actuals: step.recipe.map((l) => ({ resourceId: l.resourceId, quantity: l.quantityPerUnit })),
  }, ctx);
  if (!r.ok) throw new Error(r.error.message);
}

describe('getBoard', () => {
  it('has 7 columns in sequence with orders in the right column and stage', () => {
    const a = create();
    const b = create();
    start(a.id);
    const board = getBoard(db, now);
    expect(board.map((c) => c.step.code)).toEqual(['DESIGN', 'PRINT', 'POST', 'CNC', 'QC', 'CLEAN', 'PACK']);
    expect(board[0].inProgress.map((o) => o.code)).toEqual([a.code]);
    expect(board[0].waiting.map((o) => o.code)).toEqual([b.code]);
    expect(board[0].step.description).toBe('');
    expect(board[0].atCapacity).toBe(false);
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
    const qc = steps[4];
    const f = failInspection(db, {
      orderId: a.id, version: o.version, reworkStepId: steps[1].id, reason: 'bad',
      actuals: qc.recipe.map((l) => ({ resourceId: l.resourceId, quantity: l.quantityPerUnit })),
    }, ctx);
    expect(f.ok).toBe(true);
    const p = getOrderProgress(db, a.id);
    expect(p.map((x) => x.state)).toEqual(['done', 'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(p[1].visits).toBe(1);
    start(a.id);
    expect(getOrderProgress(db, a.id)[1].visits).toBe(2);
  });

  it('marks all steps done for a completed order', () => {
    const a = create();
    for (let i = 0; i < 7; i++) { start(a.id); complete(a.id); }
    expect(getOrderProgress(db, a.id).every((p) => p.state === 'done')).toBe(true);
    expect(getOrderByCode(db, a.code, now)).toMatchObject({ status: 'COMPLETED', stepId: null, stepName: null });
  });
});

describe('listOrders', () => {
  it('finds by code, product, case ref case-insensitively; newest first', () => {
    const a = create({ product: 'Knee' });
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
  it('returns workflow and recipe', () => {
    const w = getWorkflow(db);
    expect(w).toHaveLength(7);
    expect(w[1].recipe).toHaveLength(4);
    expect(getStepRecipe(db, steps[1].id).recipe).toHaveLength(4);
    expect(() => getStepRecipe(db, 9999)).toThrow();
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
    expect(wip).toHaveLength(7);
    expect(wip.filter((w) => w.isBottleneck)).toHaveLength(1);
    expect(wip[0]).toMatchObject({ waiting: 1, inProgress: 3, isBottleneck: true });
  });

  it('has no bottleneck when nothing is waiting', () => {
    expect(getWip(db).some((w) => w.isBottleneck)).toBe(false);
  });
});
