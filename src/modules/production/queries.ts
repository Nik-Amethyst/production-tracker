import { and, asc, desc, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { listMachines, listStations, type ShelfLife, type Station } from '@/modules/catalog';
import { isExpired } from '@/shared/dates';
import { getResourcesByIds } from '@/modules/inventory';
import { timeline } from '@/modules/traceability';
import { listLabour } from '@/modules/workforce';
import { customerOrders, deviceIds, orderOperations, orders } from './schema';
import { listCustomers } from '@/modules/customers';
import { loadRoute, loadRoutes, type RouteStep } from './route';
import type { OrderStatus, Priority, Stage, StepDef } from './domain/machine';
import { compareForColumn, isAtRisk, isLate } from './domain/status';
import { findShortages, remainingNeeds, type Shortage } from './domain/shortage';
import { explode, planShortages } from './service';
import { capacityOf, isFull } from './capacity';

/** An operation of an order's route without its recipe (stepper, progress). */
export type StepInfo = Omit<RouteStep, 'recipe'>;
/** A station as a board column or WIP row. `archived` columns only appear while they hold active orders. */
export type StationInfo = Pick<Station, 'id' | 'code' | 'name' | 'sortOrder' | 'capacityMode' | 'isInspection' | 'description'> & {
  /** The in-progress limit now (ADR-34): machines, people or the typed number; null = no limit. */
  capacity: number | null;
  archived: boolean;
};
/** An operation of the order's route, as a rework target. */
export type RouteRef = { id: number; name: string; sequence: number };

export type OrderCard = {
  id: number; code: string; productId: number; productRevision: number; product: string; caseRef: string;
  quantity: number; priority: Priority; dueDate: string; reworkCount: number; version: number;
  stage: Stage | null; status: OrderStatus;
  /** The current station's id and name (null once completed). */
  stepId: number | null; stepName: string | null;
  /** The current operation of the order's own route, with its copied recipe (null once completed). */
  operation: StepDef | null;
  /** The order's whole route, for rework targets and the stepper. */
  route: RouteRef[];
  late: boolean; atRisk: boolean;
  /**
   * Materials this active order still needs more of than is available now ("Material out of
   * stock"). Live: a posted receipt clears it, and other orders using the stock can bring it back.
   */
  shortages: Shortage[];
  /** Who is doing the current step (IN_PROGRESS only; null for steps started before ADR-32). */
  labour: { id: number; name: string } | null;
  /** Which machine runs the current step (IN_PROGRESS only; ADR-34). */
  machine: { id: number; code: string; name: string } | null;
  /** ADR-35: the shelf life copied from the product, and the device's expiry once finished. */
  shelfLife: ShelfLife | null; expiresOn: string | null; expired: boolean;
  /** ADR-36: who the order is for (null for orders made before customers). */
  customer: { id: number; code: string; name: string } | null;
  /**
   * ADR-36, ADR-47: one lot number per order and/or a serial per unit, assigned when the order
   * finishes. `deviceIds` is all of them (lot first), `serials` and `lot` split them.
   */
  hasLot: boolean; hasSerial: boolean; deviceIds: string[]; serials: string[]; lot: string | null;
  /** ADR-47: where the order's work is now (Stock, "<Station> - <Machine>", Finished Good Stock, Used in …). */
  location: string;
  /** ADR-47: a sub-order: the order that uses what it makes (null for orders people create). */
  parent: { id: number; code: string; status: OrderStatus } | null;
  /** ADR-47: the sub-orders making this order's components, with the operation that uses each. */
  subOrders: { id: number; code: string; product: string; quantity: number; status: OrderStatus; location: string; operationId: number | null }[];
  /** ADR-47: unfinished sub-orders the current operation waits for (it cannot start until they are done). */
  waitingFor: string[];
  /** ADR-41: the customer order this is item `item` of (out of `items`); null for staff-made orders. */
  customerOrder: { code: string; item: number; items: number } | null;
};

/**
 * A customer's order of one or more items (ADR-41). Its status follows its items: active while
 * any item is, cancelled when all were, otherwise completed.
 */
export type CustomerOrderView = {
  id: number; code: string; customerId: number; caseRef: string; dueDate: string; createdAt: string;
  items: OrderCard[]; status: OrderStatus; late: boolean; finished: number;
  /** ADR-50: set once it has been shipped. */
  shipped: { at: string; by: string | null; reference: string | null } | null;
};
/**
 * An active person as the Start dialog sees them: which stations their role works at, and the
 * order they are on now (null = free). The server checks all of it again on Start.
 */
export type LabourOption = { id: number; name: string; roleName: string; stationIds: number[]; busyOn: string | null };
/** An active machine at a station, as the Start dialog sees it (ADR-34); null busyOn = free. */
export type MachineOption = { id: number; code: string; name: string; typeId: number; typeName: string; stationId: number; busyOn: string | null };
export type BoardColumn = {
  step: StationInfo; inProgress: OrderCard[]; waiting: OrderCard[];
  /** ADR-43: orders whose step here is done and waits for the customer's approval. */
  approval: OrderCard[];
  atCapacity: boolean; archived: boolean;
};
export type OrderFilter = {
  /** ADR-47: sub-orders are left out unless this is true. */
  subOrders?: boolean;
  q?: string; status?: OrderStatus; stepId?: number; priority?: Priority; late?: boolean; atRisk?: boolean;
  /** Any of these statuses or steps (the Orders page's multi-select); empty or missing = all. */
  statuses?: readonly OrderStatus[]; stepIds?: readonly number[];
  /** Only orders that are (true) or are not (false) short of material. */
  short?: boolean;
};

const stripInstructions = ({ instructions: _i, ...step }: RouteStep): StepDef => step;

function loadCards(db: Db, now: Date): OrderCard[] {
  const routes = loadRoutes(db);
  const rows = db.select().from(orders).all();
  const needsOf = new Map(rows.filter((o) => o.status === 'ACTIVE').map((o) => [o.id,
    remainingNeeds(routes.get(o.id) ?? [], o.currentOperationId, o.stage as Stage | null, o.quantity)]));
  const stock = getResourcesByIds(db, [...needsOf.values()].flat().map((l) => l.resourceId));
  const people = new Map(listLabour(db, { includeArchived: true }).map((p) => [p.id, p.name]));
  const machines = new Map(listMachines(db, { includeArchived: true }).map((m) => [m.id, m]));
  const clients = new Map(listCustomers(db, { includeArchived: true }).map((c) => [c.id, c]));
  const groups = new Map(db.select().from(customerOrders).all().map((c) => [c.id, c.code]));
  const itemCount = new Map<number, number>();
  for (const o of rows) if (o.customerOrderId !== null) itemCount.set(o.customerOrderId, (itemCount.get(o.customerOrderId) ?? 0) + 1);
  const numbers = new Map<number, { serials: string[]; lot: string | null }>();
  for (const d of db.select().from(deviceIds).orderBy(asc(deviceIds.id)).all()) {
    const n = numbers.get(d.orderId) ?? { serials: [], lot: null };
    if (d.kind === 'LOT') n.lot = d.code; else n.serials.push(d.code);
    numbers.set(d.orderId, n);
  }
  const byId = new Map(rows.map((o) => [o.id, o]));
  const children = new Map<number, typeof rows>();
  for (const o of rows) if (o.parentOrderId !== null) children.set(o.parentOrderId, [...(children.get(o.parentOrderId) ?? []), o]);
  return rows.map((o) => {
    const working = o.stage === 'IN_PROGRESS' && o.status === 'ACTIVE';
    const m = o.machineId === null ? undefined : machines.get(o.machineId);
    const route = routes.get(o.id) ?? [];
    const current = o.currentOperationId === null ? undefined : route.find((s) => s.id === o.currentOperationId);
    const status = o.status as OrderStatus;
    return {
      id: o.id, code: o.code, productId: o.productId, productRevision: o.productRevision, product: o.product,
      caseRef: o.caseRef, quantity: o.quantity, priority: o.priority as Priority, dueDate: o.dueDate,
      reworkCount: o.reworkCount, version: o.version, stage: o.stage as Stage | null, status,
      stepId: o.currentStepId, stepName: current?.name ?? null,
      operation: current ? stripInstructions(current) : null,
      route: route.map(({ id, name, sequence }) => ({ id, name, sequence })),
      late: isLate({ status, dueDate: o.dueDate }, now),
      atRisk: isAtRisk({ status, dueDate: o.dueDate, stepSequence: current?.sequence ?? null }, now, route.length),
      shortages: findShortages(needsOf.get(o.id) ?? [], stock),
      labour: o.labourId !== null && working ? { id: o.labourId, name: people.get(o.labourId) ?? 'Unknown' } : null,
      machine: m && working ? { id: m.id, code: m.code, name: m.name } : null,
      shelfLife: o.shelfLifeAmount && o.shelfLifeUnit ? { amount: o.shelfLifeAmount, unit: o.shelfLifeUnit } : null,
      expiresOn: o.expiresOn, expired: isExpired(o.expiresOn, now),
      customer: (() => { const c = o.customerId === null ? undefined : clients.get(o.customerId); return c ? { id: c.id, code: c.code, name: c.name } : null; })(),
      hasLot: o.hasLot, hasSerial: o.hasSerial,
      ...(() => {
        const n = numbers.get(o.id) ?? { serials: [], lot: null };
        return { serials: n.serials, lot: n.lot, deviceIds: [...(n.lot ? [n.lot] : []), ...n.serials] };
      })(),
      location: o.location,
      parent: o.parentOrderId === null ? null : (() => { const p = byId.get(o.parentOrderId); return { id: o.parentOrderId, code: p?.code ?? '?', status: (p?.status ?? 'CANCELLED') as OrderStatus }; })(),
      subOrders: (children.get(o.id) ?? []).map((c) => ({
        id: c.id, code: c.code, product: c.product, quantity: c.quantity, status: c.status as OrderStatus, location: c.location, operationId: c.parentOperationId,
      })),
      waitingFor: status === 'ACTIVE' && o.currentOperationId !== null
        ? (children.get(o.id) ?? []).filter((c) => c.parentOperationId === o.currentOperationId && c.status === 'ACTIVE').map((c) => c.code)
        : [],
      customerOrder: o.customerOrderId === null ? null
        : { code: groups.get(o.customerOrderId) ?? '?', item: o.itemNo ?? 1, items: itemCount.get(o.customerOrderId) ?? 1 },
    };
  });
}

/**
 * What a new order of `quantity` of this product would be short of, for the "create anyway?"
 * prompt. Empty when the product cannot be found or ordered (createOrder reports that).
 */
export function checkOrderMaterials(db: Db, productId: number, quantity: number): Shortage[] {
  // The whole tree (ADR-47): the order and the sub-orders it would make.
  const p = explode(db, productId, quantity);
  return p.ok ? planShortages(db, [p.value]) : [];
}

/** Active stations in sortOrder, plus archived ones that still hold an active order. */
function boardStations(db: Db, active: OrderCard[]): StationInfo[] {
  const occupied = new Set(active.map((o) => o.stepId));
  return listStations(db, { includeArchived: true })
    .filter((s) => s.active || occupied.has(s.id))
    .map((s) => ({
      id: s.id, code: s.code, name: s.name, sortOrder: s.sortOrder, capacityMode: s.capacityMode, capacity: capacityOf(db, s),
      isInspection: s.isInspection, description: s.description, archived: !s.active,
    }));
}

export function getBoard(db: Db, now: Date): BoardColumn[] {
  const active = loadCards(db, now).filter((o) => o.status === 'ACTIVE').sort(compareForColumn);
  return boardStations(db, active).map((step) => {
    const here = active.filter((o) => o.stepId === step.id);
    const inProgress = here.filter((o) => o.stage === 'IN_PROGRESS');
    return {
      step, inProgress, waiting: here.filter((o) => o.stage === 'WAITING'),
      // ADR-43: done here, held for the customer's approval; not startable, and no load on the station.
      approval: here.filter((o) => o.stage === 'APPROVAL'),
      atCapacity: isFull(inProgress.length, step.capacity), archived: step.archived,
    };
  });
}

export function getOrderByCode(db: Db, code: string, now: Date): OrderCard | null {
  const want = code.trim().toLowerCase();
  return loadCards(db, now).find((o) => o.code.toLowerCase() === want) ?? null;
}

/** The order's copied route with recipes and instructions (empty for an unknown order). */
export function getOrderRoute(db: Db, orderId: number): RouteStep[] {
  return loadRoute(db, orderId);
}

/** Per operation of the order's route: done / current / upcoming, and how often it was started. */
export function getOrderProgress(
  db: Db, orderId: number,
): { step: StepInfo; state: 'done' | 'current' | 'upcoming'; visits: number }[] {
  const order = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order) return [];
  const route = loadRoute(db, orderId);
  const current = route.find((s) => s.id === order.currentOperationId);
  const started = timeline(db, orderId).filter((e) => e.type === 'STARTED');
  return route.map(({ recipe: _r, ...step }) => {
    let state: 'done' | 'current' | 'upcoming';
    if (order.status === 'COMPLETED') state = 'done';
    else if (!current) state = 'upcoming';
    else if (step.sequence < current.sequence) state = 'done';
    else state = step.id === current.id ? 'current' : 'upcoming';
    return { step, state, visits: started.filter((e) => e.payload.operationId === step.id).length };
  });
}

export function listOrders(db: Db, filter: OrderFilter, now: Date): OrderCard[] {
  return filterCards(loadCards(db, now), filter);
}

function filterCards(cards: OrderCard[], filter: OrderFilter): OrderCard[] {
  const q = filter.q?.trim().toLowerCase();
  return cards
    .filter((o) => filter.subOrders === true || o.parent === null)
    // Search also finds an order by its customer or a device's serial or lot (ADR-36).
    .filter((o) => !q || [o.code, o.product, o.caseRef, o.customer?.name ?? '', o.customerOrder?.code ?? '', ...o.deviceIds].some((f) => f.toLowerCase().includes(q)))
    .filter((o) => !filter.status || o.status === filter.status)
    .filter((o) => filter.stepId === undefined || o.stepId === filter.stepId)
    .filter((o) => !filter.statuses?.length || filter.statuses.includes(o.status))
    .filter((o) => !filter.stepIds?.length || (o.stepId !== null && filter.stepIds.includes(o.stepId)))
    .filter((o) => !filter.priority || o.priority === filter.priority)
    .filter((o) => filter.late === undefined || o.late === filter.late)
    .filter((o) => filter.atRisk === undefined || o.atRisk === filter.atRisk)
    .filter((o) => filter.short === undefined || (o.shortages.length > 0) === filter.short)
    .sort((a, b) => b.id - a.id);
}

export function getKpis(db: Db, now: Date) {
  // Orders people made; sub-orders are their parts (ADR-47) and show on the board instead.
  const cards = loadCards(db, now).filter((o) => o.parent === null);
  const n = (s: OrderStatus) => cards.filter((o) => o.status === s).length;
  return {
    active: n('ACTIVE'), completed: n('COMPLETED'), cancelled: n('CANCELLED'),
    late: cards.filter((o) => o.late).length, atRisk: cards.filter((o) => o.atRisk).length,
  };
}

/** Work in progress per station (the board's columns), across all products. */
export function getWip(db: Db): {
  stepId: number; stepName: string; capacity: number | null; waiting: number; inProgress: number; isBottleneck: boolean;
  /** Done and waiting for the customer's approval (ADR-43): no slot, not in `waiting`. */
  awaitingApproval: number;
}[] {
  const rows = db.select().from(orders).all().filter((o) => o.status === 'ACTIVE');
  const occupied = new Set(rows.map((o) => o.currentStepId));
  const at = (stepId: number, stage: string) => rows.filter((o) => o.currentStepId === stepId && o.stage === stage).length;
  const wip = listStations(db, { includeArchived: true }).filter((s) => s.active || occupied.has(s.id)).map((s) => ({
    stepId: s.id, stepName: s.name, capacity: capacityOf(db, s),
    // Held for approval (ADR-43): at this step but not in its queue, so counted apart, as on the board.
    waiting: at(s.id, 'WAITING'),
    inProgress: at(s.id, 'IN_PROGRESS'),
    awaitingApproval: at(s.id, 'APPROVAL'),
    isBottleneck: false,
  }));
  // Load per unit of capacity; a station without a limit is never the bottleneck.
  const load = (w: (typeof wip)[number]) => (w.capacity === null ? 0 : (w.waiting + w.inProgress) / w.capacity);
  let best: (typeof wip)[number] | null = null;
  for (const w of wip) {
    if (w.waiting > 0 && w.capacity !== null && (!best || load(w) > load(best))) best = w;
  }
  if (best) best.isBottleneck = true;
  return wip;
}

/**
 * Is the order's current step an inspection? Decides which role may start or complete it
 * (ADR-30). Null when the order or its current step does not exist; the command then refuses.
 */
export function isAtInspection(db: Db, orderId: number): boolean | null {
  const row = db.select({ isInspection: orderOperations.isInspection }).from(orders)
    .innerJoin(orderOperations, eq(orderOperations.id, orders.currentOperationId))
    .where(eq(orders.id, orderId)).get();
  return row ? row.isInspection : null;
}

/** Every active person with the stations they may work at and whether they are free (ADR-32). */
export function getLabourOptions(db: Db): LabourOption[] {
  const busy = new Map(db.select({ labourId: orders.labourId, code: orders.code }).from(orders)
    .where(and(eq(orders.status, 'ACTIVE'), eq(orders.stage, 'IN_PROGRESS'), isNotNull(orders.labourId))).all()
    .map((r) => [r.labourId!, r.code]));
  return listLabour(db).map((p) => ({
    id: p.id, name: p.name, roleName: p.roleName, stationIds: p.stationIds, busyOn: busy.get(p.id) ?? null,
  }));
}

/** Every active machine at a station, with the order it is running (ADR-34). */
export function getMachineOptions(db: Db): MachineOption[] {
  const busy = new Map(db.select({ machineId: orders.machineId, code: orders.code }).from(orders)
    .where(and(eq(orders.status, 'ACTIVE'), eq(orders.stage, 'IN_PROGRESS'), isNotNull(orders.machineId))).all()
    .map((r) => [r.machineId!, r.code]));
  return listMachines(db).filter((m) => m.stationId !== null).map((m) => ({
    id: m.id, code: m.code, name: m.name, typeId: m.typeId, typeName: m.typeName, stationId: m.stationId!,
    busyOn: busy.get(m.id) ?? null,
  }));
}

/**
 * Trace (ADR-36): the orders a search names, by device serial or lot (exact, any case) or order
 * code. A serial or lot leads to exactly one order.
 */
export function findOrdersForTrace(db: Db, query: string, now: Date): OrderCard[] {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  return loadCards(db, now).filter((o) => o.code.toUpperCase() === q || o.deviceIds.some((d) => d.toUpperCase() === q));
}

/** An order to trace and, under it, the sub-orders that made its parts, nested as deep as they go. */
export type TraceNode = { order: OrderCard; parts: TraceNode[] };

/**
 * Trace (ADR-36, ADR-54): a customer order code leads to the customer order and each of its items;
 * an order code, device serial or device lot leads to that order. Each order comes with the
 * sub-orders that made its parts (ADR-47).
 */
export function traceOrders(db: Db, query: string, now: Date): { customerOrder: CustomerOrderView | null; orders: TraceNode[] } {
  const q = query.trim().toUpperCase();
  if (!q) return { customerOrder: null, orders: [] };
  const cards = loadCards(db, now);
  const children = new Map<number, OrderCard[]>();
  for (const o of cards) if (o.parent) children.set(o.parent.id, [...(children.get(o.parent.id) ?? []), o]);
  const node = (o: OrderCard, seen: Set<number>): TraceNode => ({
    order: o,
    parts: (children.get(o.id) ?? []).filter((c) => !seen.has(c.id)).sort((a, b) => a.id - b.id)
      .map((c) => node(c, new Set([...seen, c.id]))),
  });
  const c = db.select().from(customerOrders).where(eq(customerOrders.code, q)).get();
  if (c) {
    const co = toCustomerOrder(c, cards);
    return { customerOrder: co, orders: co.items.map((o) => node(o, new Set([o.id]))) };
  }
  const found = cards.filter((o) => o.code.toUpperCase() === q || o.deviceIds.some((d) => d.toUpperCase() === q));
  return { customerOrder: null, orders: found.map((o) => node(o, new Set([o.id]))) };
}

/** Does any order name this customer? Then it is archived, not deleted. */
export function isCustomerUsed(db: Pick<Db, 'select'>, customerId: number): boolean {
  return !!db.select({ id: orders.id }).from(orders).where(eq(orders.customerId, customerId)).get();
}

function toCustomerOrder(c: typeof customerOrders.$inferSelect, cards: OrderCard[]): CustomerOrderView {
  const items = cards.filter((o) => o.customerOrder?.code === c.code).sort((a, b) => (a.customerOrder!.item - b.customerOrder!.item));
  const status: OrderStatus = items.some((o) => o.status === 'ACTIVE') ? 'ACTIVE'
    : items.length > 0 && items.every((o) => o.status === 'CANCELLED') ? 'CANCELLED' : 'COMPLETED';
  return {
    id: c.id, code: c.code, customerId: c.customerId, caseRef: c.caseRef, dueDate: c.dueDate, createdAt: c.createdAt,
    items, status, late: items.some((o) => o.late), finished: items.filter((o) => o.status === 'COMPLETED').length,
    shipped: c.shippedAt ? { at: c.shippedAt, by: c.shippedBy, reference: c.shipRef } : null,
  };
}

/** A customer's orders (ADR-41), newest first. */
export function listCustomerOrders(db: Db, customerId: number, now: Date): CustomerOrderView[] {
  const cards = loadCards(db, now);
  return db.select().from(customerOrders).where(eq(customerOrders.customerId, customerId)).orderBy(desc(customerOrders.id)).all()
    .map((c) => toCustomerOrder(c, cards));
}

export function getCustomerOrder(db: Db, code: string, now: Date): CustomerOrderView | null {
  const c = db.select().from(customerOrders).where(eq(customerOrders.code, code.trim().toUpperCase())).get();
  return c ? toCustomerOrder(c, loadCards(db, now)) : null;
}

/**
 * A row of the staff Orders list (ADR-49): an order on its own, or a customer order of several
 * items, which is the order the customer placed and ships when every item is finished. Its item
 * orders are its sub-orders: listed under it only when sub-orders are asked for.
 */
export type OrderListRow =
  | { kind: 'ORDER'; order: OrderCard }
  | { kind: 'CUSTOMER_ORDER'; group: CustomerOrderView; items: OrderCard[] };

/**
 * The Orders list, newest first. A customer order is listed when its own status matches the status
 * filter and any of its items matches the rest (its code finds it too); `items` are the matching
 * items, shown under it with sub-orders.
 */
export function listOrderRows(db: Db, filter: OrderFilter, now: Date): OrderListRow[] {
  const cards = loadCards(db, now);
  const { status, statuses, ...rest } = filter;
  // A customer order is matched on its own status; its items on everything else.
  const wanted = (s: OrderStatus) => (!status || s === status) && (!statuses?.length || statuses.includes(s));
  const matching = filterCards(cards, { ...rest, subOrders: true });
  const rows: { key: number; row: OrderListRow }[] = [];
  for (const c of db.select().from(customerOrders).all()) {
    const group = toCustomerOrder(c, cards);
    const items = matching.filter((o) => o.customerOrder?.code === c.code).sort((x, y) => x.customerOrder!.item - y.customerOrder!.item);
    if (!items.length || !wanted(group.status)) continue;
    rows.push({ key: Math.min(...group.items.map((o) => o.id)), row: { kind: 'CUSTOMER_ORDER', group, items } });
  }
  for (const o of matching) {
    if (o.customerOrder || !wanted(o.status)) continue;
    if (o.parent && !filter.subOrders) continue;
    rows.push({ key: o.id, row: { kind: 'ORDER', order: o } });
  }
  return rows.sort((a, b) => b.key - a.key).map((r) => r.row);
}

/** A customer order is ready to ship when it has not shipped, has items, and every one not cancelled is finished. */
export function readyToShip(group: CustomerOrderView): boolean {
  if (group.shipped) return false;
  const live = group.items.filter((o) => o.status !== 'CANCELLED');
  return live.length > 0 && live.every((o) => o.status === 'COMPLETED');
}
