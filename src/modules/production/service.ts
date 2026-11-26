import { and, asc, count, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT, tooLong } from '@/shared/limits';
import { normaliseActor } from '@/shared/actor';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import {
  consume, getResourcesByIds, release, reserve,
  type Line, type MovementRef, type ResourceView,
} from '@/modules/inventory';
import { record, type EventType, type NewEvent } from '@/modules/traceability';
import { orders, recipeLines } from './schema';
import { workflowStations } from './workflow';
import {
  decideCancel, decideComplete, decideFail, decideStart, plannedLines,
  type OrderState, type OrderStatus, type Priority, type Stage, type StepDef,
} from './domain/machine';

export type Ctx = { actor: string | null; now: Date };

const STALE = 'This order changed — refreshed.';
const REASON_TOO_LONG = `Reason must be ${MAX_TEXT} characters or fewer`;
const NOT_FOUND = 'Order not found — it may have been reset.';

// ---------- create input ----------

function isCalendarDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const QTY_MSG = 'Quantity must be a whole number from 1 to 100';

export const createOrderSchema: z.ZodType<{
  product: string; caseRef: string; quantity: number; priority: Priority; dueDate: string;
}> = z.object({
  product: z.string({ error: 'Enter a product' }).trim()
    .min(1, { error: 'Enter a product' })
    .max(80, { error: 'Product must be 80 characters or fewer' }),
  caseRef: z.string({ error: 'Case reference must be text' }).trim()
    .max(40, { error: 'Case reference must be 40 characters or fewer' }),
  // Form posts send strings: accept only whole-number strings, never '' / '1.5' / 'abc'.
  quantity: z.preprocess(
    (v) => (typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? Number(v) : v),
    z.number({ error: QTY_MSG }).int({ error: QTY_MSG }).min(1, { error: QTY_MSG }).max(100, { error: QTY_MSG }),
  ),
  priority: z.enum(['NORMAL', 'URGENT'], { error: 'Priority must be Normal or Urgent' }),
  dueDate: z.string({ error: 'Enter a due date' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Due date must be a valid date (YYYY-MM-DD)' })
    .refine(isCalendarDate, { error: 'Due date must be a valid date (YYYY-MM-DD)' }),
});

// ---------- loaders ----------

type OrderRow = typeof orders.$inferSelect;

function toState(r: OrderRow): OrderState {
  return {
    id: r.id, code: r.code, status: r.status as OrderStatus, currentStepId: r.currentStepId,
    stage: r.stage as Stage | null, quantity: r.quantity, reworkCount: r.reworkCount, version: r.version,
  };
}

function loadSteps(tx: Tx): StepDef[] {
  const lines = tx.select().from(recipeLines).orderBy(asc(recipeLines.id)).all();
  return workflowStations(tx).map((s) => ({
    id: s.id, code: s.code, name: s.name, sequence: s.sequence, capacity: s.capacity, isInspection: s.isInspection,
    recipe: lines.filter((l) => l.stepId === s.id)
      .map((l) => ({ resourceId: l.resourceId, quantityPerUnit: l.quantityPerUnit })),
  }));
}

type Loaded = { order: OrderState; steps: StepDef[]; step: StepDef | undefined };

/** Load order + workflow; NOT_FOUND / STALE_VERSION before any side effect. */
function load(tx: Tx, orderId: number, version: number): Result<Loaded> {
  const row = tx.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!row) return err('NOT_FOUND', NOT_FOUND);
  if (row.version !== version) return err('STALE_VERSION', STALE);
  const all = loadSteps(tx);
  const order = toState(row);
  return ok({ order, steps: all, step: all.find((s) => s.id === order.currentStepId) });
}

/** Optimistic-locked update; 0 rows changed → STALE_VERSION (rolls back the command). */
function saveOrder(
  tx: Tx, order: OrderState, ctx: Ctx,
  patch: Partial<Pick<OrderRow, 'status' | 'currentStepId' | 'stage' | 'reworkCount'>>,
): Result<void> {
  const res = tx.update(orders)
    .set({ ...patch, version: order.version + 1, updatedAt: ctx.now.toISOString() })
    .where(and(eq(orders.id, order.id), eq(orders.version, order.version)))
    .run();
  return res.changes === 0 ? err('STALE_VERSION', STALE) : ok(undefined);
}

// ---------- helpers ----------

function refOf(order: OrderState, stepId: number, ctx: Ctx): MovementRef {
  return { orderId: order.id, orderCode: order.code, stepId, actor: normaliseActor(ctx.actor), at: ctx.now.toISOString() };
}

function event(
  order: OrderState, type: EventType, step: StepDef | null, ctx: Ctx, payload?: Record<string, unknown>,
): NewEvent {
  return {
    orderId: order.id, orderCode: order.code, type, stepId: step?.id ?? null, stepName: step?.name ?? null,
    payload, actor: normaliseActor(ctx.actor), at: ctx.now.toISOString(),
  };
}

function materialReservation(tx: Tx, step: StepDef, quantity: number): Line[] {
  const lines = plannedLines(step, quantity);
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  return lines.filter((l) => views.find((v) => v.id === l.resourceId)?.kind === 'MATERIAL');
}

/** actuals must cover exactly the step's recipe resources, once each, finite, 0..MAX_QTY. */
function validateActuals(step: StepDef, actuals: unknown): Result<Line[]> {
  const bad = err('INVALID_INPUT', `Enter an actual quantity of 0 or more for each resource of ${step.name}`, 'actuals');
  if (!Array.isArray(actuals) || actuals.length !== step.recipe.length) return bad;
  const expected = new Set(step.recipe.map((r) => r.resourceId));
  const seen = new Set<number>();
  const out: Line[] = [];
  for (const a of actuals as Partial<Line>[]) {
    const id = a?.resourceId;
    const q = a?.quantity;
    if (typeof id !== 'number' || !expected.has(id) || seen.has(id)) return bad;
    if (typeof q !== 'number' || !Number.isFinite(q) || q < 0) return bad;
    if (q > MAX_QTY) return err('INVALID_INPUT', `Actual quantities must be ${MAX_QTY_TEXT} or less`, 'actuals');
    seen.add(id);
    out.push({ resourceId: id, quantity: roundQty(q) });
  }
  return ok(out);
}

function lineReport(tx: Tx, step: StepDef, quantity: number, actuals: Line[]) {
  const planned = plannedLines(step, quantity);
  const views: ResourceView[] = getResourcesByIds(tx, planned.map((l) => l.resourceId));
  return planned.map((p) => {
    const v = views.find((x) => x.id === p.resourceId);
    return {
      resourceId: p.resourceId, resourceName: v?.name ?? '', unit: v?.unit ?? '', planned: p.quantity,
      actual: actuals.find((a) => a.resourceId === p.resourceId)?.quantity ?? 0,
    };
  });
}

/** Shared by complete and fail: validate actuals, release own reservation, consume actuals. */
function consumeStep(tx: Tx, order: OrderState, step: StepDef, actuals: unknown, ctx: Ctx) {
  const lines = validateActuals(step, actuals);
  if (!lines.ok) return lines;
  const used = consume(tx, materialReservation(tx, step, order.quantity), lines.value, refOf(order, step.id, ctx));
  if (!used.ok) return used;
  return ok(lineReport(tx, step, order.quantity, lines.value));
}

// ---------- commands ----------

export function createOrder(db: Db, input: unknown, ctx: Ctx): Result<{ id: number; code: string }> {
  const parsed = createOrderSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    return err('INVALID_INPUT', issue.message, field === undefined ? undefined : String(field));
  }
  const v = parsed.data;
  return runCommand(db, (tx) => {
    const first = loadSteps(tx)[0];
    if (!first) return err('NOT_FOUND', 'No workflow steps are configured');
    const { max } = tx.select({ max: sql<number | null>`max(cast(substr(${orders.code}, 5) as integer))` })
      .from(orders).get()!;
    const code = `ORD-${String((max ?? 0) + 1).padStart(4, '0')}`;
    const at = ctx.now.toISOString();
    const row = tx.insert(orders).values({
      code, product: v.product, caseRef: v.caseRef, quantity: v.quantity, priority: v.priority, dueDate: v.dueDate,
      status: 'ACTIVE', currentStepId: first.id, stage: 'WAITING', reworkCount: 0, version: 0,
      createdAt: at, updatedAt: at,
    }).returning().get();
    record(tx, [event(toState(row), 'CREATED', first, ctx, {
      product: v.product, caseRef: v.caseRef, quantity: v.quantity, priority: v.priority, dueDate: v.dueDate,
    })]);
    return ok({ id: row.id, code });
  });
}

export function startStep(db: Db, input: { orderId: number; version: number }, ctx: Ctx): Result<{ code: string }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, step } = l.value;
    if (!step) return order.status !== 'ACTIVE' ? err('NOT_ACTIVE', 'Order is not active') : err('WRONG_STAGE', 'Order has no current step');
    const [{ n }] = tx.select({ n: count() }).from(orders).where(and(
      eq(orders.status, 'ACTIVE'), eq(orders.currentStepId, step.id), eq(orders.stage, 'IN_PROGRESS'),
    )).all();
    const d = decideStart(order, step, n);
    if (!d.ok) return d;
    const reserved = reserve(tx, materialReservation(tx, step, order.quantity), refOf(order, step.id, ctx));
    if (!reserved.ok) return reserved;
    record(tx, [event(order, 'STARTED', step, ctx)]);
    const saved = saveOrder(tx, order, ctx, { stage: 'IN_PROGRESS' });
    if (!saved.ok) return saved;
    return ok({ code: order.code });
  });
}

export function completeStep(
  db: Db, input: { orderId: number; version: number; actuals: Line[] }, ctx: Ctx,
): Result<{ code: string; finished: boolean }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, steps: all, step } = l.value;
    const d = decideComplete(order, all);
    if (!d.ok) return d;
    const lines = consumeStep(tx, order, step!, input.actuals, ctx);
    if (!lines.ok) return lines;
    const finished = 'finished' in d.value;
    const events = [event(order, 'COMPLETED_STEP', step!, ctx, { lines: lines.value })];
    if (finished) events.push(event(order, 'FINISHED', step!, ctx));
    record(tx, events);
    const saved = saveOrder(tx, order, ctx, 'nextStepId' in d.value
      ? { currentStepId: d.value.nextStepId, stage: 'WAITING' }
      : { status: 'COMPLETED', currentStepId: null, stage: null });
    if (!saved.ok) return saved;
    return ok({ code: order.code, finished });
  });
}

export function failInspection(
  db: Db,
  input: { orderId: number; version: number; actuals: Line[]; reworkStepId: number; reason: string },
  ctx: Ctx,
): Result<{ code: string }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, steps: all, step } = l.value;
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (tooLong(reason)) return err('INVALID_INPUT', REASON_TOO_LONG, 'reason');
    const d = decideFail(order, all, input.reworkStepId, reason);
    if (!d.ok) return d;
    const target = all.find((s) => s.id === d.value.reworkStepId)!;
    const lines = consumeStep(tx, order, step!, input.actuals, ctx);
    if (!lines.ok) return lines;
    record(tx, [
      event(order, 'INSPECTION_FAILED', step!, ctx, { reason, lines: lines.value }),
      event(order, 'REWORK_SENT', step!, ctx, { toStepId: target.id, toStepName: target.name }),
    ]);
    const saved = saveOrder(tx, order, ctx, {
      currentStepId: target.id, stage: 'WAITING', reworkCount: order.reworkCount + 1,
    });
    if (!saved.ok) return saved;
    return ok({ code: order.code });
  });
}

export function cancelOrder(
  db: Db, input: { orderId: number; version: number; reason?: string }, ctx: Ctx,
): Result<{ code: string }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, step } = l.value;
    const d = decideCancel(order);
    if (!d.ok) return d;
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (tooLong(reason)) return err('INVALID_INPUT', REASON_TOO_LONG, 'reason');
    let released: Line[] = [];
    if (d.value.wasInProgress && step) {
      released = materialReservation(tx, step, order.quantity);
      release(tx, released, refOf(order, step.id, ctx));
    }
    record(tx, [event(order, 'CANCELLED', step ?? null, ctx, { reason, releasedReservation: released })]);
    const saved = saveOrder(tx, order, ctx, { status: 'CANCELLED', stage: null });
    if (!saved.ok) return saved;
    return ok({ code: order.code });
  });
}

/** Is the station still referenced by production data (recipe lines or an order's current step)? */
export function isStationUsed(db: Db | Tx, stationId: number): boolean {
  return !!db.select({ id: recipeLines.id }).from(recipeLines).where(eq(recipeLines.stepId, stationId)).get()
    || !!db.select({ id: orders.id }).from(orders).where(eq(orders.currentStepId, stationId)).get();
}
