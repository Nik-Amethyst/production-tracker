import { and, count, eq, inArray, like, sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT, tooLong } from '@/shared/limits';
import { normaliseActor } from '@/shared/actor';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import {
  consume, getResourcesByIds, hasMovementsForStep, isStocked, pickSerials, productItemId, receive, release, reserve, reservedForOrder,
  returnSerials, stockNumbersLike, takeSerials, type Line, type MovementRef, type ResourceView,
} from '@/modules/inventory';
import { hasEventsForLabourer, hasEventsForMachine, hasEventsForStep, record, type EventType, type NewEvent } from '@/modules/traceability';
import { getMachine, getProductCode, listStations, orderability } from '@/modules/catalog';
import { getCustomer } from '@/modules/customers';
import { getLabourer } from '@/modules/workforce';
import { customerOrders, deviceIds, orderOperationLines, orderOperations, orders } from './schema';
import { loadRoute } from './route';
import { capacityOf } from './capacity';
import { addPeriod, localYmd } from '@/shared/dates';
import { findShortages, formatShortages, type Shortage } from './domain/shortage';
import {
  decideCancel, decideApprove, decideComplete, decideRequestChanges, decideFail, decideStart, plannedLines,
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
const PRODUCT_MSG = 'Choose a product';

/** Form posts send strings: accept only whole-number strings, never '' / '1.5' / 'abc'. */
const wholeNumber = (v: unknown) => (typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? Number(v) : v);

const CUSTOMER_MSG = 'Choose a customer';

export const createOrderSchema: z.ZodType<{
  productId: number; customerId: number; caseRef: string; quantity: number; priority: Priority; dueDate: string; acceptShortage?: boolean;
}> = z.object({
  productId: z.preprocess(
    wholeNumber,
    z.number({ error: PRODUCT_MSG }).int({ error: PRODUCT_MSG }).min(1, { error: PRODUCT_MSG }),
  ),
  customerId: z.preprocess(
    wholeNumber,
    z.number({ error: CUSTOMER_MSG }).int({ error: CUSTOMER_MSG }).min(1, { error: CUSTOMER_MSG }),
  ),
  caseRef: z.string({ error: 'Case reference must be text' }).trim()
    .max(40, { error: 'Case reference must be 40 characters or fewer' }),
  quantity: z.preprocess(
    wholeNumber,
    z.number({ error: QTY_MSG }).int({ error: QTY_MSG }).min(1, { error: QTY_MSG }).max(100, { error: QTY_MSG }),
  ),
  priority: z.enum(['NORMAL', 'URGENT'], { error: 'Priority must be Normal or Urgent' }),
  dueDate: z.string({ error: 'Enter a due date' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Due date must be a valid date (YYYY-MM-DD)' })
    .refine(isCalendarDate, { error: 'Due date must be a valid date (YYYY-MM-DD)' }),
  /** The user saw the material shortage and chose to create the order anyway. */
  acceptShortage: z.boolean().optional(),
});

// ---------- loaders ----------

type OrderRow = typeof orders.$inferSelect;

/** The engine works on operations: its currentStepId is the current operation's id. */
function toState(r: OrderRow): OrderState {
  return {
    id: r.id, code: r.code, status: r.status as OrderStatus, currentStepId: r.currentOperationId,
    stage: r.stage as Stage | null, quantity: r.quantity, reworkCount: r.reworkCount, version: r.version,
  };
}

type Loaded = { order: OrderState; steps: StepDef[]; step: StepDef | undefined };

/** Load the order and its own copied route; NOT_FOUND / STALE_VERSION before any side effect. */
function load(tx: Tx, orderId: number, version: number): Result<Loaded> {
  const row = tx.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!row) return err('NOT_FOUND', NOT_FOUND);
  if (row.version !== version) return err('STALE_VERSION', STALE);
  const route = loadRoute(tx, orderId);
  const order = toState(row);
  return ok({ order, steps: route, step: route.find((s) => s.id === order.currentStepId) });
}

/** Where an order stands on its route: the operation, and its station for the board. */
const at = (step: StepDef) => ({ currentOperationId: step.id, currentStepId: step.stationId });

/** Optimistic-locked update; 0 rows changed → STALE_VERSION (rolls back the command). */
function saveOrder(
  tx: Tx, order: OrderState, ctx: Ctx,
  patch: Partial<Pick<OrderRow, 'status' | 'currentStepId' | 'currentOperationId' | 'stage' | 'reworkCount' | 'labourId' | 'machineId' | 'expiresOn' | 'location'>>,
): Result<void> {
  const res = tx.update(orders)
    .set({ ...patch, version: order.version + 1, updatedAt: ctx.now.toISOString() })
    .where(and(eq(orders.id, order.id), eq(orders.version, order.version)))
    .run();
  return res.changes === 0 ? err('STALE_VERSION', STALE) : ok(undefined);
}

// ---------- helpers ----------

/** Ledger rows keep stepId = the station id. */
function refOf(order: OrderState, step: StepDef, ctx: Ctx): MovementRef {
  return {
    orderId: order.id, orderCode: order.code, stepId: step.stationId, actor: normaliseActor(ctx.actor), at: ctx.now.toISOString(),
  };
}

/** Events keep stepId = station id and stepName = station name; the payload adds operationId. */
function event(
  order: OrderState, type: EventType, step: StepDef | null, ctx: Ctx, payload?: Record<string, unknown>,
): NewEvent {
  return {
    orderId: order.id, orderCode: order.code, type, stepId: step?.stationId ?? null, stepName: step?.name ?? null,
    payload: step ? { ...payload, operationId: step.id } : payload,
    actor: normaliseActor(ctx.actor), at: ctx.now.toISOString(),
  };
}

/** Materials a new order of `quantity` would be short of: its whole BOM against today's stock. */
export function orderShortages(
  tx: Db | Tx, bom: { resourceId: number; quantityPerUnit: number; step?: string }[], quantity: number,
): Shortage[] {
  const needs = bom.map((b) => ({ resourceId: b.resourceId, quantity: roundQty(b.quantityPerUnit * quantity), step: b.step }));
  return findShortages(needs, getResourcesByIds(tx, needs.map((n) => n.resourceId)));
}

function materialReservation(tx: Tx, step: StepDef, quantity: number): Line[] {
  const lines = plannedLines(step, quantity);
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  return lines.filter((l) => views.find((v) => v.id === l.resourceId)?.kind === 'MATERIAL');
}

/** The step's planned component lines (ADR-47): other products it uses, kept in stock. */
function componentLines(tx: Tx, step: StepDef, quantity: number): Line[] {
  const lines = plannedLines(step, quantity);
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  return lines.filter((l) => views.find((v) => v.id === l.resourceId)?.kind === 'PRODUCT');
}

/** The step's planned lines kept in stock: materials and components (ADR-47). */
function stockedLines(tx: Tx, step: StepDef, quantity: number): Line[] {
  const lines = plannedLines(step, quantity);
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  return lines.filter((l) => isStocked(views.find((v) => v.id === l.resourceId)?.kind ?? ''));
}

/**
 * Components this step still needs reserved at Start (ADR-47): normally none, as they were
 * reserved when the order was made or when its sub-orders finished; after a rework sends the order
 * back to this step, the components it used are gone and come from stock again.
 */
function componentTopUp(tx: Tx, order: OrderState, step: StepDef): Line[] {
  const held = new Map(reservedForOrder(tx, order.id).map((l) => [l.resourceId, l.quantity]));
  return componentLines(tx, step, order.quantity)
    .map((l) => ({ resourceId: l.resourceId, quantity: roundQty(l.quantity - (held.get(l.resourceId) ?? 0)) }))
    .filter((l) => l.quantity > 0);
}

/** What Complete releases before consuming: the step's materials and its reserved components. */
function stepReservation(tx: Tx, order: OrderState, step: StepDef): Line[] {
  const held = new Map(reservedForOrder(tx, order.id).map((l) => [l.resourceId, l.quantity]));
  return [
    ...materialReservation(tx, step, order.quantity),
    ...componentLines(tx, step, order.quantity).map((l) => ({ resourceId: l.resourceId, quantity: Math.min(l.quantity, held.get(l.resourceId) ?? 0) }))
      .filter((l) => l.quantity > 0),
  ];
}

/** Where a step runs (ADR-47): "<Station> - <machine ID>" (e.g. "3D Printing (SLM) - SLM-01"), or the station alone. */
export const locationOf = (stepName: string, machineCode: string | null) => (machineCode ? `${stepName} - ${machineCode}` : stepName);
export const FINISHED_GOODS = 'Finished Good Stock';
export const IN_STOCK = 'Stock';

// ---------- explosion (ADR-47) ----------

/**
 * What one order needs made, worked out before anything is written: each component its BOM uses
 * is taken from available stock first (reserved for the order), and a sub-order builds the rest,
 * exploded the same way. `taken` keeps one explosion from counting the same stock twice.
 */
export type Plan = {
  product: Extract<ReturnType<typeof orderability>, { ok: true }>['value'];
  quantity: number;
  /** Component stock reserved for this order, per BOM line. */
  fromStock: { resourceId: number; quantity: number; operationSeq: number }[];
  /** Sub-orders, with the operation (by sequence) of this order that uses what they make. */
  subs: { plan: Plan; operationSeq: number; resourceId: number }[];
};

const MAX_DEPTH = 8;

export function explode(tx: Db | Tx, productId: number, quantity: number, taken = new Map<number, number>(), depth = 0): Result<Plan> {
  if (depth > MAX_DEPTH) return err('INVALID_INPUT', 'Products are nested too deep — check the BOMs for a loop', 'productId');
  const product = orderability(tx, productId);
  if (!product.ok) return product;
  const views = new Map(getResourcesByIds(tx, product.value.bom.map((b) => b.resourceId)).map((r) => [r.id, r]));
  const plan: Plan = { product: product.value, quantity, fromStock: [], subs: [] };
  for (const b of product.value.bom) {
    const r = views.get(b.resourceId);
    if (!r || r.kind !== 'PRODUCT' || r.productId === null) continue;
    const need = Math.ceil(roundQty(b.quantityPerUnit * quantity));
    const free = Math.max(0, Math.floor(roundQty(r.available - (taken.get(r.id) ?? 0))));
    const stock = Math.min(need, free);
    taken.set(r.id, (taken.get(r.id) ?? 0) + stock);
    if (stock > 0) plan.fromStock.push({ resourceId: r.id, quantity: stock, operationSeq: b.operationSeq });
    if (need > stock) {
      const sub = explode(tx, r.productId, need - stock, taken, depth + 1);
      if (!sub.ok) return sub.error.code === 'NOT_ORDERABLE' ? err('NOT_ORDERABLE', `Component ${sub.error.message}`, 'productId') : sub;
      plan.subs.push({ plan: sub.value, operationSeq: b.operationSeq, resourceId: r.id });
    }
  }
  return ok(plan);
}

/** Every material a plan's orders need, summed (the shortage check covers sub-orders too). */
function planMaterials(plan: Plan): { resourceId: number; quantityPerUnit: number; step?: string }[] {
  const stepAt = new Map(plan.product.operations.map((o) => [o.sequence, o.stationName]));
  const own = plan.product.bom.map((b) => ({
    resourceId: b.resourceId, quantityPerUnit: roundQty(b.quantityPerUnit * plan.quantity), step: stepAt.get(b.operationSeq),
  }));
  return [...own, ...plan.subs.flatMap((s) => planMaterials(s.plan))];
}

/** Materials the orders of these plans would be short of, against today's stock (ADR-25, ADR-47). */
export function planShortages(tx: Db | Tx, plans: Plan[]): Shortage[] {
  // Quantities are already totals: pass them as one unit each.
  return orderShortages(tx, plans.flatMap(planMaterials), 1);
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
  // Serial-numbered units the step used, and the lots they came from (ADR-47).
  const sn = takeSerials(tx, lines.value, { orderId: order.id, orderCode: order.code, at: ctx.now.toISOString() });
  if (!sn.ok) return sn;
  const used = consume(tx, stepReservation(tx, order, step), lines.value, refOf(order, step, ctx), sn.value.lots);
  if (!used.ok) return used;
  // Sub-orders whose output this step used are now part of this order (ADR-47).
  tx.update(orders).set({ location: `Used in ${order.code}` }).where(and(eq(orders.parentOrderId, order.id), eq(orders.parentOperationId, step.id), eq(orders.status, 'COMPLETED'))).run();
  return ok(lineReport(tx, step, order.quantity, lines.value).map((l) => {
    const serials = sn.value.serials.get(l.resourceId);
    return serials?.length ? { ...l, serials } : l;
  }));
}

// ---------- commands ----------

/** Copy the product's SOP and BOM onto the order: one operation per SOP step, BOM lines on theirs. */
function copyRoute(tx: Tx, orderId: number, p: Extract<ReturnType<typeof orderability>, { ok: true }>['value']): StepDef[] {
  const stations = new Map(listStations(tx, { includeArchived: true }).map((s) => [s.id, s]));
  return p.operations.map((o) => {
    const station = stations.get(o.stationId)!;
    const id = tx.insert(orderOperations).values({
      orderId, sequence: o.sequence, stationId: o.stationId, stationName: o.stationName,
      isInspection: station.isInspection, needsApproval: station.needsApproval, instructions: o.instructions,
    }).returning({ id: orderOperations.id }).get().id;
    const recipe = [
      ...o.resources,
      ...p.bom.filter((b) => b.operationSeq === o.sequence)
        .map((b) => ({ resourceId: b.resourceId, quantityPerUnit: b.quantityPerUnit })),
    ];
    if (recipe.length) tx.insert(orderOperationLines).values(recipe.map((r) => ({ operationId: id, ...r }))).run();
    return {
      id, stationId: o.stationId, code: o.stationCode, name: o.stationName, sequence: o.sequence,
      capacity: capacityOf(tx, station), isInspection: station.isInspection, needsApproval: station.needsApproval, recipe,
    };
  });
}

export function createOrder(db: Db, input: unknown, ctx: Ctx): Result<{ id: number; code: string }> {
  const parsed = createOrderSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    return err('INVALID_INPUT', issue.message, field === undefined ? undefined : String(field));
  }
  const v = parsed.data;
  return runCommand(db, (tx) => insertOrder(tx, v, ctx));
}

type OrderInput = z.infer<typeof createOrderSchema>;

/** Next code with this prefix: ORD-0001 for orders people create, SUB-0001 for sub-orders (ADR-47). */
function nextCode(tx: Tx, prefix: 'ORD' | 'SUB'): string {
  const { max } = tx.select({ max: sql<number | null>`max(cast(substr(${orders.code}, 5) as integer))` })
    .from(orders).where(like(orders.code, `${prefix}-%`)).get()!;
  return `${prefix}-${String((max ?? 0) + 1).padStart(4, '0')}`;
}

type Parent = { id: number; code: string; operationId: number };

/** One production order inside the caller's transaction; `item` links it to a customer order (ADR-41). */
function insertOrder(
  tx: Tx, v: OrderInput, ctx: Ctx, item?: { customerOrderId: number; customerOrderCode: string; itemNo: number },
): Result<{ id: number; code: string }> {
  // An active customer (ADR-36): archived ones keep their orders but take no new ones.
  const customer = getCustomer(tx, v.customerId);
  if (!customer) return err('INVALID_INPUT', CUSTOMER_MSG, 'customerId');
  if (!customer.active) return err('INVALID_INPUT', `${customer.name} is archived — choose another customer`, 'customerId');
  const plan = explode(tx, v.productId, v.quantity);
  if (!plan.ok) {
    return plan.error.code === 'NOT_FOUND'
      ? err('INVALID_INPUT', PRODUCT_MSG, 'productId')
      : err(plan.error.code, plan.error.message, 'productId');
  }
  // Every material the whole tree needs, against what is available now (ADR-25, ADR-47).
  const shortages = planShortages(tx, [plan.value]);
  if (shortages.length > 0 && v.acceptShortage !== true) {
    return err('MATERIAL_SHORT', `Not enough material for this order: ${formatShortages(shortages)}.`);
  }
  return insertPlan(tx, plan.value, v, customer, ctx, { item, short: shortages.length > 0 });
}

/** Write a plan: the order, its route, its component reservations, then its sub-orders (ADR-47). */
function insertPlan(
  tx: Tx, plan: Plan, v: OrderInput, customer: NonNullable<ReturnType<typeof getCustomer>>, ctx: Ctx,
  opts: { item?: { customerOrderId: number; customerOrderCode: string; itemNo: number }; parent?: Parent; short: boolean },
): Result<{ id: number; code: string }> {
  const p = plan.product;
  const { item, parent } = opts;
  const code = nextCode(tx, parent ? 'SUB' : 'ORD');
  const ts = ctx.now.toISOString();
  const row = tx.insert(orders).values({
    code, productId: p.product.id, productRevision: p.product.revision, product: p.product.name,
    caseRef: v.caseRef, quantity: plan.quantity, priority: v.priority, dueDate: v.dueDate,
    shelfLifeAmount: p.product.shelfLife?.amount ?? null, shelfLifeUnit: p.product.shelfLife?.unit ?? null,
    customerId: customer.id, hasLot: p.product.hasLot, hasSerial: p.product.hasSerial,
    customerOrderId: item?.customerOrderId ?? null, itemNo: item?.itemNo ?? null,
    parentOrderId: parent?.id ?? null, parentOperationId: parent?.operationId ?? null, location: IN_STOCK,
    status: 'ACTIVE', currentStepId: null, currentOperationId: null, stage: 'WAITING', reworkCount: 0, version: 0,
    createdAt: ts, updatedAt: ts,
  }).returning().get();
  // orderability guarantees at least one operation.
  const route = copyRoute(tx, row.id, p);
  const first = route[0];
  tx.update(orders).set(at(first)).where(eq(orders.id, row.id)).run();
  const opOf = (seq: number) => route.find((s) => s.sequence === seq)!;
  // Component stock reserved for this order now, so no other order counts it (ADR-47).
  for (const f of plan.fromStock) {
    const r = reserve(tx, [{ resourceId: f.resourceId, quantity: f.quantity }], refOf(toState(row), opOf(f.operationSeq), ctx));
    if (!r.ok) return r;
  }
  const made: { code: string; product: string; quantity: number }[] = [];
  for (const sub of plan.subs) {
    const child = insertPlan(tx, sub.plan, { ...v, productId: sub.plan.product.product.id, quantity: sub.plan.quantity }, customer, ctx, {
      parent: { id: row.id, code, operationId: opOf(sub.operationSeq).id }, short: false,
    });
    if (!child.ok) return child;
    made.push({ code: child.value.code, product: sub.plan.product.product.name, quantity: sub.plan.quantity });
  }
  record(tx, [event(toState(row), 'CREATED', first, ctx, {
    productId: p.product.id, productCode: p.product.code, product: p.product.name, productRevision: p.product.revision,
    caseRef: v.caseRef, quantity: plan.quantity, priority: v.priority, dueDate: v.dueDate,
    customerId: customer.id, customerCode: customer.code, customer: customer.name,
    ...(item ? { customerOrderCode: item.customerOrderCode, itemNo: item.itemNo } : {}),
    ...(parent ? { parentOrderCode: parent.code } : {}),
    ...(plan.fromStock.length ? { fromStock: plan.fromStock.map((f) => ({ resourceId: f.resourceId, quantity: f.quantity })) } : {}),
    ...(made.length ? { subOrders: made } : {}),
    ...(opts.short ? { materialShort: true } : {}),
  })]);
  return ok({ id: row.id, code });
}

export const MAX_ITEMS = 20;
const ITEMS_MSG = `Add from 1 to ${MAX_ITEMS} items`;

export const customerOrderSchema = z.object({
  customerId: z.preprocess(wholeNumber, z.number({ error: CUSTOMER_MSG }).int({ error: CUSTOMER_MSG }).min(1, { error: CUSTOMER_MSG })),
  caseRef: z.string({ error: 'Case reference must be text' }).trim()
    .max(40, { error: 'Case reference must be 40 characters or fewer' }).default(''),
  dueDate: z.string({ error: 'Enter a due date' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Due date must be a valid date (YYYY-MM-DD)' })
    .refine(isCalendarDate, { error: 'Due date must be a valid date (YYYY-MM-DD)' }),
  items: z.array(z.object({ productId: z.unknown(), quantity: z.unknown() }), { error: ITEMS_MSG })
    .min(1, { error: ITEMS_MSG }).max(MAX_ITEMS, { error: ITEMS_MSG }),
  /** Staff choose it for every item (ADR-47); a customer's order is Normal. */
  priority: z.enum(['NORMAL', 'URGENT'], { error: 'Priority must be Normal or Urgent' }).default('NORMAL'),
  /**
   * A customer's order is taken even when material is short (ADR-38); staff are asked first, as for
   * one product (ADR-25, ADR-47): false refuses with MATERIAL_SHORT.
   */
  acceptShortage: z.boolean().default(true),
});

/** Each item as one validated order input; an error names its row as `items.<i>.<field>`. */
function itemInputs(v: z.infer<typeof customerOrderSchema>): Result<OrderInput[]> {
  const seen = new Set<unknown>();
  const out: OrderInput[] = [];
  for (const [i, it] of v.items.entries()) {
    const id = wholeNumber(it.productId);
    if (typeof id === 'number' && seen.has(id)) return err('INVALID_INPUT', 'This product is already in the order — change its quantity instead', `items.${i}.productId`);
    seen.add(id);
    const one = createOrderSchema.safeParse({
      productId: it.productId, customerId: v.customerId, caseRef: v.caseRef, quantity: it.quantity,
      priority: v.priority, dueDate: v.dueDate, acceptShortage: true,
    });
    if (!one.success) {
      const issue = one.error.issues[0];
      return err('INVALID_INPUT', issue.message, `items.${i}.${String(issue.path[0] ?? 'productId')}`);
    }
    out.push(one.data);
  }
  return ok(out);
}

/** What these items, with their sub-orders, would be short of now (ADR-47); empty when unknown. */
export function itemsShortages(db: Db | Tx, items: { productId: number; quantity: number }[]): Shortage[] {
  const taken = new Map<number, number>();
  const plans: Plan[] = [];
  for (const it of items) {
    const p = explode(db, it.productId, it.quantity, taken);
    if (!p.ok) return [];
    plans.push(p.value);
  }
  return planShortages(db, plans);
}

/**
 * An order of one or more items (ADR-41, ADR-47): a CO-#### record and one production order per
 * item, all in one transaction, so a bad item leaves nothing behind. Items share the customer,
 * case reference, needed-by date and priority; each follows its own product's route. A product
 * appears once (change its quantity instead). Errors on an item name its field as `items.<i>.<field>`.
 */
export function createCustomerOrder(
  db: Db, input: unknown, ctx: Ctx,
): Result<{ code: string; orders: { id: number; code: string }[] }> {
  const parsed = customerOrderSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return err('INVALID_INPUT', issue.message, issue.path.length ? issue.path.map(String).join('.') : undefined);
  }
  const v = parsed.data;
  const inputs = itemInputs(v);
  if (!inputs.ok) return inputs;
  return runCommand(db, (tx) => {
    if (!v.acceptShortage) {
      const short = itemsShortages(tx, inputs.value);
      if (short.length > 0) return err('MATERIAL_SHORT', `Not enough material for this order: ${formatShortages(short)}.`);
    }
    const { max } = tx.select({ max: sql<number | null>`max(cast(substr(${customerOrders.code}, 4) as integer))` })
      .from(customerOrders).get()!;
    const code = `CO-${String((max ?? 0) + 1).padStart(4, '0')}`;
    const co = tx.insert(customerOrders).values({
      code, customerId: v.customerId as number, caseRef: v.caseRef, dueDate: v.dueDate,
      createdAt: ctx.now.toISOString(), createdBy: normaliseActor(ctx.actor) ?? 'Unknown',
    }).returning({ id: customerOrders.id }).get();
    const made: { id: number; code: string }[] = [];
    for (const [i, one] of inputs.value.entries()) {
      const r = insertOrder(tx, one, ctx, { customerOrderId: co.id, customerOrderCode: code, itemNo: i + 1 });
      if (!r.ok) {
        const f = r.error.field;
        return err(r.error.code, r.error.message, f === 'productId' || f === 'quantity' ? `items.${i}.${f}` : f);
      }
      made.push(r.value);
    }
    return ok({ code, orders: made });
  });
}

/**
 * Number a finished order's devices (ADR-36, ADR-47): one `LOT-<product>-<YYMMDD>-<NN>` for the
 * order when it has lot numbers, and `SN-<product>-<YYMMDD>-<NN>` per unit when it has serials.
 * NN counts that product's numbers of that kind that day; the unique index on the code is the backstop.
 */
function assignDeviceIds(tx: Tx, o: OrderRow, now: Date): { lot: string | null; serials: string[] } {
  const productCode = getProductCode(tx, o.productId) ?? `P${o.productId}`;
  const day = localYmd(now).slice(2).replace(/-/g, '');
  // ADR-47, ADR-48: a receipt of the product's stock item may have numbered lots or serials the same day.
  const itemId = productItemId(tx, o.productId);
  const numbers = (kind: 'SERIAL' | 'LOT', count: number) => {
    const prefix = `${kind === 'SERIAL' ? 'SN' : 'LOT'}-${productCode}-${day}-`;
    const taken = [
      ...tx.select({ code: deviceIds.code }).from(deviceIds).where(like(deviceIds.code, `${prefix}%`)).all().map((r) => r.code),
      ...(itemId === null ? [] : stockNumbersLike(tx, itemId, kind, prefix)),
    ].map((c) => Number(c.slice(prefix.length))).filter(Number.isFinite);
    let next = taken.length ? Math.max(...taken) + 1 : 1;
    const codes = Array.from({ length: count }, () => `${prefix}${String(next++).padStart(2, '0')}`);
    if (codes.length) tx.insert(deviceIds).values(codes.map((code) => ({ orderId: o.id, kind, code }))).run();
    return codes;
  };
  const lot = o.hasLot ? numbers('LOT', 1)[0] : null;
  return { lot, serials: o.hasSerial ? numbers('SERIAL', o.quantity) : [] };
}

/** The order a person is working on now (ACTIVE, IN_PROGRESS), or null when they are free. */
export function busyOn(db: Db | Tx, labourerId: number): string | null {
  return db.select({ code: orders.code }).from(orders).where(and(
    eq(orders.labourId, labourerId), eq(orders.status, 'ACTIVE'), eq(orders.stage, 'IN_PROGRESS'),
  )).get()?.code ?? null;
}

/** Has this person ever been put on a step (now or in history)? Then they are archived, not deleted. */
export function isLabourerUsed(db: Db | Tx, labourerId: number): boolean {
  return !!db.select({ id: orders.id }).from(orders).where(eq(orders.labourId, labourerId)).get()
    || hasEventsForLabourer(db, labourerId);
}

/** The order a machine is running now (ACTIVE, IN_PROGRESS), or null when it is free (ADR-34). */
export function machineBusyOn(db: Db | Tx, machineId: number): string | null {
  return db.select({ code: orders.code }).from(orders).where(and(
    eq(orders.machineId, machineId), eq(orders.status, 'ACTIVE'), eq(orders.stage, 'IN_PROGRESS'),
  )).get()?.code ?? null;
}

/** Has this machine ever run a step (now or in history)? Then it is archived, not deleted. */
export function isMachineUsed(db: Db | Tx, machineId: number): boolean {
  return !!db.select({ id: orders.id }).from(orders).where(eq(orders.machineId, machineId)).get()
    || hasEventsForMachine(db, machineId);
}

/** The machine types (MACHINE resources) a step books hours on; empty for a step with no machine. */
export function machineTypesOf(tx: Db | Tx, step: StepDef): ResourceView[] {
  return getResourcesByIds(tx, step.recipe.map((r) => r.resourceId)).filter((r) => r.kind === 'MACHINE');
}

const CHOOSE_MACHINE = 'Choose which machine runs this step';

/**
 * Which machine runs the step (ADR-34): one is needed exactly when the step books machine hours.
 * It must be active, at the step's station, of a type the step uses, and not running another step.
 */
function checkMachine(tx: Tx, machineId: unknown, step: StepDef): Result<{ id: number; code: string; name: string } | null> {
  const types = machineTypesOf(tx, step);
  const none = machineId === undefined || machineId === null;
  if (types.length === 0) {
    return none ? ok(null) : err('INVALID_INPUT', `${step.name} uses no machine for this order`, 'machineId');
  }
  if (none || !Number.isSafeInteger(machineId) || (machineId as number) < 1) return err('INVALID_INPUT', CHOOSE_MACHINE, 'machineId');
  const m = getMachine(tx, machineId as number);
  const gone = (why: string) => err('MACHINE_UNAVAILABLE', why, 'machineId');
  if (!m) return gone('That machine is no longer on the list — choose another.');
  if (!m.active) return gone(`${m.code} is archived — choose another machine.`);
  if (m.stationId !== step.stationId) return gone(`${m.code} is not at ${step.name} — choose another machine.`);
  if (!types.some((t) => t.id === m.typeId)) {
    return gone(`${m.code} is a ${m.typeName}; this step needs ${types.map((t) => t.name).join(' or ')} — choose another machine.`);
  }
  const on = machineBusyOn(tx, m.id);
  if (on) return gone(`${m.code} is already running ${on} — choose another machine.`);
  return ok({ id: m.id, code: m.code, name: m.name });
}

const CHOOSE_LABOUR = 'Choose who does this step';

/**
 * Who may take this step (ADR-32): an active person, whose active role works at the step's
 * station, who is not on another step. Checked inside the Start transaction.
 */
function checkLabour(tx: Tx, labourId: unknown, step: StepDef): Result<{ id: number; name: string; role: string }> {
  if (!Number.isSafeInteger(labourId) || (labourId as number) < 1) return err('INVALID_INPUT', CHOOSE_LABOUR, 'labourId');
  const p = getLabourer(tx, labourId as number);
  const gone = (why: string) => err('LABOUR_UNAVAILABLE', why, 'labourId');
  if (!p) return gone('That person is no longer on the list — choose someone else.');
  if (!p.active) return gone(`${p.name} is archived — choose someone else.`);
  if (!p.stationIds.includes(step.stationId)) return gone(`${p.name} (${p.roleName}) cannot work at ${step.name} — choose someone else.`);
  const on = busyOn(tx, p.id);
  if (on) return gone(`${p.name} is already working on ${on} — choose someone else.`);
  return ok({ id: p.id, name: p.name, role: p.roleName });
}

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE';

export function startStep(
  db: Db, input: { orderId: number; version: number; labourId: number; machineId?: number | null }, ctx: Ctx,
): Result<{ code: string; labour: string; machine: string | null }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, step } = l.value;
    if (!step) return order.status !== 'ACTIVE' ? err('NOT_ACTIVE', 'Order is not active') : err('WRONG_STAGE', 'Order has no current step');
    const [{ n }] = tx.select({ n: count() }).from(orders).where(and(
      // Capacity belongs to the station: count every product's orders in progress there.
      eq(orders.status, 'ACTIVE'), eq(orders.currentStepId, step.stationId), eq(orders.stage, 'IN_PROGRESS'),
    )).all();
    const d = decideStart(order, step, n);
    if (!d.ok) return d;
    // ADR-47: a step that uses components waits until the sub-orders making them are finished.
    const parts = tx.select({ code: orders.code }).from(orders).where(and(
      eq(orders.parentOrderId, order.id), eq(orders.parentOperationId, step.id), eq(orders.status, 'ACTIVE'),
    )).all().map((r) => r.code);
    if (parts.length) return err('PARTS_NOT_READY', `${order.code} waits for ${parts.join(', ')} — they make the parts ${step.name} uses`);
    const who = checkLabour(tx, input.labourId, step);
    if (!who.ok) return who;
    const mc = checkMachine(tx, input.machineId, step);
    if (!mc.ok) return mc;
    const machine = mc.value;
    const reserved = reserve(tx, [...materialReservation(tx, step, order.quantity), ...componentTopUp(tx, order, step)], refOf(order, step, ctx));
    if (!reserved.ok) return reserved;
    // The material transfer (ADR-47): what the step uses moves from Stock to where it runs.
    const location = locationOf(step.name, machine?.code ?? null);
    const picked = pickSerials(tx, stockedLines(tx, step, order.quantity), { orderId: order.id, orderCode: order.code, at: ctx.now.toISOString() }, location);
    if (!picked.ok) return picked;
    // Not the parts a step already used before a rework sent the order back here: they stay used.
    tx.update(orders).set({ location }).where(and(
      eq(orders.parentOrderId, order.id), eq(orders.parentOperationId, step.id), eq(orders.status, 'COMPLETED'),
      sql`${orders.location} NOT LIKE 'Used in %'`,
    )).run();
    record(tx, [event(order, 'STARTED', step, ctx, {
      labourId: who.value.id, labourName: who.value.name, labourRole: who.value.role,
      ...(machine ? { machineId: machine.id, machineCode: machine.code, machineName: machine.name } : {}),
    })]);
    let saved: Result<void>;
    try {
      saved = saveOrder(tx, order, ctx, { stage: 'IN_PROGRESS', labourId: who.value.id, machineId: machine?.id ?? null, location });
    } catch (e) {
      // The partial unique indexes (one person / one machine, one step) caught what the checks could not see.
      if (isUniqueViolation(e)) {
        return String((e as Error).message).includes('machine_id') && machine
          ? err('MACHINE_UNAVAILABLE', `${machine.code} is already running another order — choose another machine.`, 'machineId')
          : err('LABOUR_UNAVAILABLE', `${who.value.name} is already working on another order — choose someone else.`, 'labourId');
      }
      throw e;
    }
    if (!saved.ok) return saved;
    return ok({ code: order.code, labour: who.value.name, machine: machine?.code ?? null });
  });
}

/** A finished sub-order's output: received into its product's stock item and reserved for the parent (ADR-47). */
function toStock(tx: Tx, row: OrderRow, ids: { lot: string | null; serials: string[] }, step: StepDef, ctx: Ctx): Result<void> {
  const itemId = productItemId(tx, row.productId);
  const parent = tx.select().from(orders).where(eq(orders.id, row.parentOrderId!)).get();
  if (itemId === null || !parent) return ok(undefined);
  const at = ctx.now.toISOString();
  const got = receive(tx, [{ resourceId: itemId, quantity: row.quantity, lot: ids.lot, serials: ids.serials }], {
    receiptId: null, receiptCode: null, actor: normaliseActor(ctx.actor), at,
    madeBy: { orderId: row.id, orderCode: row.code, stepId: step.stationId },
  });
  if (!got.ok) return got;
  if (parent.status !== 'ACTIVE') return ok(undefined);
  const op = loadRoute(tx, parent.id).find((s) => s.id === row.parentOperationId);
  return reserve(tx, [{ resourceId: itemId, quantity: row.quantity }], {
    orderId: parent.id, orderCode: parent.code, stepId: op?.stationId ?? step.stationId, actor: normaliseActor(ctx.actor), at,
  });
}

export function completeStep(
  db: Db, input: { orderId: number; version: number; actuals: Line[] }, ctx: Ctx,
): Result<{ code: string; finished: boolean; awaitingApproval?: true }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, steps: all, step } = l.value;
    const row = tx.select().from(orders).where(eq(orders.id, order.id)).get()!;
    // Sub-orders are internal: the customer approves only what they ordered (ADR-43, ADR-47).
    const d = decideComplete(order, all, row.customerId !== null && row.parentOrderId === null);
    if (!d.ok) return d;
    const lines = consumeStep(tx, order, step!, input.actuals, ctx);
    if (!lines.ok) return lines;
    if ('awaitApproval' in d.value) {
      // ADR-43: the work is done and recorded; the order stays here until the customer approves.
      record(tx, [
        event(order, 'COMPLETED_STEP', step!, ctx, { lines: lines.value }),
        event(order, 'APPROVAL_REQUESTED', step!, ctx),
      ]);
      const held = saveOrder(tx, order, ctx, { stage: 'APPROVAL', labourId: null, machineId: null });
      if (!held.ok) return held;
      return ok({ code: order.code, finished: false, awaitingApproval: true });
    }
    const finished = 'finished' in d.value;
    // A finished device expires its shelf life after today's (server local) date (ADR-35).
    const expiresOn = finished && row.shelfLifeAmount && row.shelfLifeUnit
      ? addPeriod(localYmd(ctx.now), row.shelfLifeAmount, row.shelfLifeUnit) : null;
    // Every finished device gets its serial, or the order its lot, to trace it back (ADR-36).
    // A sub-order's units go into its product's stock item, which needs the numbers the product has
    // now (ADR-47), even when they were switched on after the sub-order was made.
    const item = finished && row.parentOrderId !== null ? productItemId(tx, row.productId) : null;
    const flags = item === null ? null : getResourcesByIds(tx, [item])[0];
    const numbered = flags ? { ...row, hasLot: row.hasLot || flags.hasLot, hasSerial: row.hasSerial || flags.hasSerial } : row;
    // Keep the flags it was numbered with, so its pages head the numbers it got.
    if (flags && (numbered.hasLot !== row.hasLot || numbered.hasSerial !== row.hasSerial)) {
      tx.update(orders).set({ hasLot: numbered.hasLot, hasSerial: numbered.hasSerial }).where(eq(orders.id, row.id)).run();
    }
    const ids = finished ? assignDeviceIds(tx, numbered, ctx.now) : null;
    const events = [event(order, 'COMPLETED_STEP', step!, ctx, { lines: lines.value })];
    if (finished) {
      events.push(event(order, 'FINISHED', step!, ctx, {
        ...(expiresOn ? { expiresOn } : {}),
        ...(ids!.serials.length ? { serials: ids!.serials } : {}),
        ...(ids!.lot ? { lot: ids!.lot } : {}),
      }));
    }
    record(tx, events);
    // ADR-47: a finished sub-order's units go into stock, reserved for the order that uses them.
    if (finished && row.parentOrderId !== null) {
      const stocked = toStock(tx, row, ids!, step!, ctx);
      if (!stocked.ok) return stocked;
    }
    const next = 'nextStepId' in d.value ? all.find((s) => s.id === (d.value as { nextStepId: number }).nextStepId)! : null;
    const saved = saveOrder(tx, order, ctx, next
      ? { ...at(next), stage: 'WAITING', labourId: null, machineId: null }
      : {
        status: 'COMPLETED', currentStepId: null, currentOperationId: null, stage: null, labourId: null, machineId: null, expiresOn,
        location: row.parentOrderId !== null ? IN_STOCK : FINISHED_GOODS,
      });
    if (!saved.ok) return saved;
    return ok({ code: order.code, finished });
  });
}

/**
 * ADR-43: the customer approves the step that waits for them (or staff record an approval given by
 * email or phone, `onBehalf`); the order moves to its next step, waiting. `note` goes on the timeline.
 */
export function approveStep(
  db: Db, input: { orderId: number; version: number; note?: string; onBehalf?: boolean }, ctx: Ctx,
): Result<{ code: string; step: string }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, steps: all, step } = l.value;
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (tooLong(note)) return err('INVALID_INPUT', REASON_TOO_LONG, 'note');
    if (input.onBehalf && note === '') return err('INVALID_INPUT', 'Say how the customer approved, e.g. "Email from Dr. Mali, 30 Nov"', 'note');
    const d = decideApprove(order, all);
    if (!d.ok) return d;
    const next = all.find((s) => s.id === d.value.nextStepId)!;
    record(tx, [event(order, 'APPROVED', step!, ctx, { note, onBehalf: input.onBehalf === true })]);
    const saved = saveOrder(tx, order, ctx, { ...at(next), stage: 'WAITING' });
    if (!saved.ok) return saved;
    return ok({ code: order.code, step: step!.name });
  });
}

/**
 * ADR-43: the customer asks for changes to the step that waits for them; the order goes back to
 * that step, waiting, and counts as rework. The reason goes on the timeline for the people who redo it.
 */
export function requestChanges(
  db: Db, input: { orderId: number; version: number; reason: string; onBehalf?: boolean }, ctx: Ctx,
): Result<{ code: string; step: string }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, step } = l.value;
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (tooLong(reason)) return err('INVALID_INPUT', REASON_TOO_LONG, 'reason');
    const d = decideRequestChanges(order, reason);
    if (!d.ok) return d;
    record(tx, [event(order, 'CHANGES_REQUESTED', step!, ctx, { reason, onBehalf: input.onBehalf === true })]);
    const saved = saveOrder(tx, order, ctx, { stage: 'WAITING', reworkCount: order.reworkCount + 1 });
    if (!saved.ok) return saved;
    return ok({ code: order.code, step: step!.name });
  });
}

export function failInspection(
  db: Db,
  input: { orderId: number; version: number; actuals: Line[]; reworkOperationId: number; reason: string },
  ctx: Ctx,
): Result<{ code: string }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, steps: all, step } = l.value;
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (tooLong(reason)) return err('INVALID_INPUT', REASON_TOO_LONG, 'reason');
    const d = decideFail(order, all, input.reworkOperationId, reason);
    if (!d.ok) return d;
    const target = all.find((s) => s.id === d.value.reworkOperationId)!;
    const lines = consumeStep(tx, order, step!, input.actuals, ctx);
    if (!lines.ok) return lines;
    record(tx, [
      event(order, 'INSPECTION_FAILED', step!, ctx, { reason, lines: lines.value }),
      event(order, 'REWORK_SENT', step!, ctx, {
        toStepId: target.stationId, toStepName: target.name, toOperationId: target.id,
      }),
    ]);
    const saved = saveOrder(tx, order, ctx, {
      ...at(target), stage: 'WAITING', reworkCount: order.reworkCount + 1, labourId: null, machineId: null,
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
    // ADR-47: a sub-order goes with its order; cancel that one instead.
    const row = tx.select().from(orders).where(eq(orders.id, order.id)).get()!;
    if (row.parentOrderId !== null) {
      const parent = tx.select({ code: orders.code, status: orders.status }).from(orders).where(eq(orders.id, row.parentOrderId)).get();
      if (parent?.status === 'ACTIVE') return err('INVALID_INPUT', `${order.code} makes parts for ${parent.code} — cancel ${parent.code} instead`, 'reason');
    }
    const cancelled = cancelTree(tx, order, step ?? null, reason, ctx);
    if (!cancelled.ok) return cancelled;
    return ok({ code: order.code });
  });
}

/**
 * Cancel an order and, first, its unfinished sub-orders (ADR-47): everything still reserved for it
 * is released (materials of a step in progress, components reserved for it) and serial-numbered
 * units it picked go back to Stock.
 */
function cancelTree(tx: Tx, order: OrderState, step: StepDef | null, reason: string, ctx: Ctx): Result<void> {
  const kids = tx.select().from(orders).where(and(eq(orders.parentOrderId, order.id), eq(orders.status, 'ACTIVE'))).all();
  for (const k of kids) {
    const kState = toState(k);
    const kStep = loadRoute(tx, k.id).find((s) => s.id === k.currentOperationId) ?? null;
    const r = cancelTree(tx, kState, kStep, `${order.code} was cancelled${reason ? ` — ${reason}` : ''}`, ctx);
    if (!r.ok) return r;
  }
  const released = reservedForOrder(tx, order.id);
  if (released.length) {
    release(tx, released, { orderId: order.id, orderCode: order.code, stepId: step?.stationId ?? 0, actor: normaliseActor(ctx.actor), at: ctx.now.toISOString() });
  }
  returnSerials(tx, order.id, ctx.now.toISOString());
  // Finished sub-orders whose output a step had taken but not used: their units are back in Stock.
  tx.update(orders).set({ location: IN_STOCK }).where(and(
    eq(orders.parentOrderId, order.id), eq(orders.status, 'COMPLETED'), sql`${orders.location} NOT LIKE 'Used in %'`,
  )).run();
  record(tx, [event(order, 'CANCELLED', step, ctx, { reason, releasedReservation: released })]);
  return saveOrder(tx, order, ctx, { status: 'CANCELLED', stage: null, labourId: null, machineId: null });
}

// ---------- references (for deleting master data) ----------

/**
 * Does anything in production or its history point at this station: an order's current step
 * (any status), an operation on any order's copied route, a ledger row or an event?
 */
export function isStationUsed(db: Db | Tx, stationId: number): boolean {
  return !!db.select({ id: orders.id }).from(orders).where(eq(orders.currentStepId, stationId)).get()
    || !!db.select({ id: orderOperations.id }).from(orderOperations).where(eq(orderOperations.stationId, stationId)).get()
    || hasMovementsForStep(db, stationId)
    || hasEventsForStep(db, stationId);
}

/** Is the resource on any order's copied recipe? */
export function isResourceUsed(db: Db | Tx, resourceId: number): boolean {
  return !!db.select({ id: orderOperationLines.id }).from(orderOperationLines)
    .where(eq(orderOperationLines.resourceId, resourceId)).get();
}

/** Has any order (any status) been made of this product? */
export function isProductUsed(db: Db | Tx, productId: number): boolean {
  return !!db.select({ id: orders.id }).from(orders).where(eq(orders.productId, productId)).get();
}

export const SHIPPED = 'Shipped';

/**
 * Ship a customer order (ADR-50): only once every item not cancelled is finished, and only once.
 * Records when, by whom and the courier's reference (optional), moves its items from Finished Good
 * Stock to Shipped, and puts a SHIPPED event on each item's history.
 */
export function shipCustomerOrder(
  db: Db, input: { code: string; reference?: string }, ctx: Ctx,
): Result<{ code: string; items: number }> {
  return runCommand(db, (tx) => {
    const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
    if (reference.length > 80) return err('INVALID_INPUT', 'Shipping reference must be 80 characters or fewer', 'reference');
    const c = tx.select().from(customerOrders).where(eq(customerOrders.code, String(input.code).trim().toUpperCase())).get();
    if (!c) return err('NOT_FOUND', 'Customer order not found — it may have been reset.');
    if (c.shippedAt) return err('WRONG_STATUS', `${c.code} was already shipped`);
    const items = tx.select().from(orders).where(eq(orders.customerOrderId, c.id)).all();
    const live = items.filter((o) => o.status !== 'CANCELLED');
    if (live.length === 0) return err('WRONG_STATUS', `${c.code} has nothing to ship — every item was cancelled`);
    const open = live.filter((o) => o.status !== 'COMPLETED').map((o) => o.code);
    if (open.length) return err('WRONG_STATUS', `${c.code} can't ship yet: ${open.join(', ')} ${open.length === 1 ? 'is' : 'are'} not finished`);
    const at = ctx.now.toISOString();
    const actor = normaliseActor(ctx.actor);
    const done = tx.update(customerOrders).set({ shippedAt: at, shippedBy: actor, shipRef: reference || null })
      .where(and(eq(customerOrders.id, c.id), sql`${customerOrders.shippedAt} IS NULL`)).run();
    if (done.changes !== 1) return err('STALE_VERSION', `${c.code} was just shipped by someone else — refreshed.`);
    tx.update(orders).set({ location: SHIPPED }).where(inArray(orders.id, live.map((o) => o.id))).run();
    record(tx, live.map((o) => ({
      orderId: o.id, orderCode: o.code, type: 'SHIPPED' as const, stepId: null, stepName: null,
      payload: { customerOrderCode: c.code, ...(reference ? { reference } : {}) }, actor, at,
    })));
    return ok({ code: c.code, items: live.length });
  });
}
