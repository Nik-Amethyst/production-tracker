import { and, count, eq, like, sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT, tooLong } from '@/shared/limits';
import { normaliseActor } from '@/shared/actor';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import {
  consume, getResourcesByIds, hasMovementsForStep, release, reserve,
  type Line, type MovementRef, type ResourceView,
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
  patch: Partial<Pick<OrderRow, 'status' | 'currentStepId' | 'currentOperationId' | 'stage' | 'reworkCount' | 'labourId' | 'machineId' | 'expiresOn'>>,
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
  tx: Db | Tx, bom: { resourceId: number; quantityPerUnit: number }[], quantity: number,
): Shortage[] {
  const needs = bom.map((b) => ({ resourceId: b.resourceId, quantity: roundQty(b.quantityPerUnit * quantity) }));
  return findShortages(needs, getResourcesByIds(tx, needs.map((n) => n.resourceId)));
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
  const used = consume(tx, materialReservation(tx, step, order.quantity), lines.value, refOf(order, step, ctx));
  if (!used.ok) return used;
  return ok(lineReport(tx, step, order.quantity, lines.value));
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

/** One production order inside the caller's transaction; `item` links it to a customer order (ADR-41). */
function insertOrder(
  tx: Tx, v: OrderInput, ctx: Ctx, item?: { customerOrderId: number; customerOrderCode: string; itemNo: number },
): Result<{ id: number; code: string }> {
  {
    const product = orderability(tx, v.productId);
    if (!product.ok) {
      return product.error.code === 'NOT_FOUND'
        ? err('INVALID_INPUT', PRODUCT_MSG, 'productId')
        : err(product.error.code, product.error.message, 'productId');
    }
    const p = product.value;
    // An active customer (ADR-36): archived ones keep their orders but take no new ones.
    const customer = getCustomer(tx, v.customerId);
    if (!customer) return err('INVALID_INPUT', CUSTOMER_MSG, 'customerId');
    if (!customer.active) return err('INVALID_INPUT', `${customer.name} is archived — choose another customer`, 'customerId');
    // Every material the whole route needs, against what is available now (ADR-25).
    const shortages = orderShortages(tx, p.bom, v.quantity);
    if (shortages.length > 0 && v.acceptShortage !== true) {
      return err('MATERIAL_SHORT', `Not enough material for this order: ${formatShortages(shortages)}.`);
    }
    const { max } = tx.select({ max: sql<number | null>`max(cast(substr(${orders.code}, 5) as integer))` })
      .from(orders).get()!;
    const code = `ORD-${String((max ?? 0) + 1).padStart(4, '0')}`;
    const ts = ctx.now.toISOString();
    const row = tx.insert(orders).values({
      code, productId: p.product.id, productRevision: p.product.revision, product: p.product.name,
      caseRef: v.caseRef, quantity: v.quantity, priority: v.priority, dueDate: v.dueDate,
      shelfLifeAmount: p.product.shelfLife?.amount ?? null, shelfLifeUnit: p.product.shelfLife?.unit ?? null,
      customerId: customer.id, tracking: p.product.tracking,
      customerOrderId: item?.customerOrderId ?? null, itemNo: item?.itemNo ?? null,
      status: 'ACTIVE', currentStepId: null, currentOperationId: null, stage: 'WAITING', reworkCount: 0, version: 0,
      createdAt: ts, updatedAt: ts,
    }).returning().get();
    // orderability guarantees at least one operation.
    const first = copyRoute(tx, row.id, p)[0];
    tx.update(orders).set(at(first)).where(eq(orders.id, row.id)).run();
    record(tx, [event(toState(row), 'CREATED', first, ctx, {
      productId: p.product.id, productCode: p.product.code, product: p.product.name, productRevision: p.product.revision,
      caseRef: v.caseRef, quantity: v.quantity, priority: v.priority, dueDate: v.dueDate,
      customerId: customer.id, customerCode: customer.code, customer: customer.name,
      ...(item ? { customerOrderCode: item.customerOrderCode, itemNo: item.itemNo } : {}),
      ...(shortages.length > 0 ? { materialShort: true } : {}),
    })]);
    return ok({ id: row.id, code });
  }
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
});

/**
 * A customer's order of one or more items (ADR-41): a CO-#### record and one production order per
 * item, all in one transaction, so a bad item leaves nothing behind. Items share the customer,
 * case reference and needed-by date; each follows its own product's route. A product appears once
 * (change its quantity instead). Material shortages are accepted, as for any customer order
 * (ADR-38). Errors on an item name its field as `items.<i>.<field>`.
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
  const seen = new Set<unknown>();
  for (const [i, it] of v.items.entries()) {
    const id = wholeNumber(it.productId);
    if (typeof id === 'number' && seen.has(id)) return err('INVALID_INPUT', 'This product is already in the order — change its quantity instead', `items.${i}.productId`);
    seen.add(id);
  }
  return runCommand(db, (tx) => {
    const { max } = tx.select({ max: sql<number | null>`max(cast(substr(${customerOrders.code}, 4) as integer))` })
      .from(customerOrders).get()!;
    const code = `CO-${String((max ?? 0) + 1).padStart(4, '0')}`;
    const co = tx.insert(customerOrders).values({
      code, customerId: v.customerId as number, caseRef: v.caseRef, dueDate: v.dueDate,
      createdAt: ctx.now.toISOString(), createdBy: normaliseActor(ctx.actor) ?? 'Unknown',
    }).returning({ id: customerOrders.id }).get();
    const made: { id: number; code: string }[] = [];
    for (const [i, it] of v.items.entries()) {
      const one = createOrderSchema.safeParse({
        productId: it.productId, customerId: v.customerId, caseRef: v.caseRef, quantity: it.quantity,
        priority: 'NORMAL', dueDate: v.dueDate, acceptShortage: true,
      });
      if (!one.success) {
        const issue = one.error.issues[0];
        return err('INVALID_INPUT', issue.message, `items.${i}.${String(issue.path[0] ?? 'productId')}`);
      }
      const r = insertOrder(tx, one.data, ctx, { customerOrderId: co.id, customerOrderCode: code, itemNo: i + 1 });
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
 * Number a finished order's devices (ADR-36): `SN-<product>-<YYMMDD>-<NN>` per unit, or one
 * `LOT-<product>-<YYMMDD>-<NN>` for the order. NN counts that product's numbers of that kind that
 * day; the unique index on the code is the backstop.
 */
function assignDeviceIds(tx: Tx, o: OrderRow, now: Date): { kind: 'SERIAL' | 'LOT'; codes: string[] } {
  const productCode = getProductCode(tx, o.productId) ?? `P${o.productId}`;
  const day = localYmd(now).slice(2).replace(/-/g, '');
  const prefix = `${o.tracking === 'SERIAL' ? 'SN' : 'LOT'}-${productCode}-${day}-`;
  const taken = tx.select({ code: deviceIds.code }).from(deviceIds).where(like(deviceIds.code, `${prefix}%`)).all()
    .map((r) => Number(r.code.slice(prefix.length))).filter(Number.isFinite);
  let next = taken.length ? Math.max(...taken) + 1 : 1;
  const count = o.tracking === 'SERIAL' ? o.quantity : 1;
  const codes = Array.from({ length: count }, () => `${prefix}${String(next++).padStart(2, '0')}`);
  tx.insert(deviceIds).values(codes.map((code) => ({ orderId: o.id, kind: o.tracking, code }))).run();
  return { kind: o.tracking, codes };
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
    const who = checkLabour(tx, input.labourId, step);
    if (!who.ok) return who;
    const mc = checkMachine(tx, input.machineId, step);
    if (!mc.ok) return mc;
    const machine = mc.value;
    const reserved = reserve(tx, materialReservation(tx, step, order.quantity), refOf(order, step, ctx));
    if (!reserved.ok) return reserved;
    record(tx, [event(order, 'STARTED', step, ctx, {
      labourId: who.value.id, labourName: who.value.name, labourRole: who.value.role,
      ...(machine ? { machineId: machine.id, machineCode: machine.code, machineName: machine.name } : {}),
    })]);
    let saved: Result<void>;
    try {
      saved = saveOrder(tx, order, ctx, { stage: 'IN_PROGRESS', labourId: who.value.id, machineId: machine?.id ?? null });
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

export function completeStep(
  db: Db, input: { orderId: number; version: number; actuals: Line[] }, ctx: Ctx,
): Result<{ code: string; finished: boolean; awaitingApproval?: true }> {
  return runCommand(db, (tx) => {
    const l = load(tx, input.orderId, input.version);
    if (!l.ok) return l;
    const { order, steps: all, step } = l.value;
    const row = tx.select().from(orders).where(eq(orders.id, order.id)).get()!;
    const d = decideComplete(order, all, row.customerId !== null);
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
    const ids = finished ? assignDeviceIds(tx, row, ctx.now) : null;
    const events = [event(order, 'COMPLETED_STEP', step!, ctx, { lines: lines.value })];
    if (finished) {
      events.push(event(order, 'FINISHED', step!, ctx, {
        ...(expiresOn ? { expiresOn } : {}),
        ...(ids!.kind === 'SERIAL' ? { serials: ids!.codes } : { lot: ids!.codes[0] }),
      }));
    }
    record(tx, events);
    const next = 'nextStepId' in d.value ? all.find((s) => s.id === (d.value as { nextStepId: number }).nextStepId)! : null;
    const saved = saveOrder(tx, order, ctx, next
      ? { ...at(next), stage: 'WAITING', labourId: null, machineId: null }
      : { status: 'COMPLETED', currentStepId: null, currentOperationId: null, stage: null, labourId: null, machineId: null, expiresOn });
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
    let released: Line[] = [];
    if (d.value.wasInProgress && step) {
      released = materialReservation(tx, step, order.quantity);
      release(tx, released, refOf(order, step, ctx));
    }
    record(tx, [event(order, 'CANCELLED', step ?? null, ctx, { reason, releasedReservation: released })]);
    const saved = saveOrder(tx, order, ctx, { status: 'CANCELLED', stage: null, labourId: null, machineId: null });
    if (!saved.ok) return saved;
    return ok({ code: order.code });
  });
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
