import { eq } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { listStations, type Station } from '@/modules/catalog';
import { timeline } from '@/modules/traceability';
import { orders } from './schema';
import { loadRoute, loadRoutes, type RouteStep } from './route';
import type { OrderStatus, Priority, Stage, StepDef } from './domain/machine';
import { compareForColumn, isAtRisk, isLate } from './domain/status';

/** An operation of an order's route without its recipe (stepper, progress). */
export type StepInfo = Omit<RouteStep, 'recipe'>;
/** A station as a board column or WIP row. `archived` columns only appear while they hold active orders. */
export type StationInfo = Pick<Station, 'id' | 'code' | 'name' | 'sortOrder' | 'capacity' | 'isInspection' | 'description'> & {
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
};
export type BoardColumn = {
  step: StationInfo; inProgress: OrderCard[]; waiting: OrderCard[]; atCapacity: boolean; archived: boolean;
};
export type OrderFilter = { q?: string; status?: OrderStatus; stepId?: number; priority?: Priority; late?: boolean; atRisk?: boolean };

const stripInstructions = ({ instructions: _i, ...step }: RouteStep): StepDef => step;

function loadCards(db: Db, now: Date): OrderCard[] {
  const routes = loadRoutes(db);
  return db.select().from(orders).all().map((o) => {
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
    };
  });
}

/** Active stations in sortOrder, plus archived ones that still hold an active order. */
function boardStations(db: Db, active: OrderCard[]): StationInfo[] {
  const occupied = new Set(active.map((o) => o.stepId));
  return listStations(db, { includeArchived: true })
    .filter((s) => s.active || occupied.has(s.id))
    .map((s) => ({
      id: s.id, code: s.code, name: s.name, sortOrder: s.sortOrder, capacity: s.capacity,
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
      atCapacity: inProgress.length >= step.capacity, archived: step.archived,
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
  const q = filter.q?.trim().toLowerCase();
  return loadCards(db, now)
    .filter((o) => !q || [o.code, o.product, o.caseRef].some((f) => f.toLowerCase().includes(q)))
    .filter((o) => !filter.status || o.status === filter.status)
    .filter((o) => filter.stepId === undefined || o.stepId === filter.stepId)
    .filter((o) => !filter.priority || o.priority === filter.priority)
    .filter((o) => filter.late === undefined || o.late === filter.late)
    .filter((o) => filter.atRisk === undefined || o.atRisk === filter.atRisk)
    .sort((a, b) => (a.code < b.code ? 1 : a.code > b.code ? -1 : 0));
}

export function getKpis(db: Db, now: Date) {
  const cards = loadCards(db, now);
  const n = (s: OrderStatus) => cards.filter((o) => o.status === s).length;
  return {
    active: n('ACTIVE'), completed: n('COMPLETED'), cancelled: n('CANCELLED'),
    late: cards.filter((o) => o.late).length, atRisk: cards.filter((o) => o.atRisk).length,
  };
}

/** Work in progress per station (the board's columns), across all products. */
export function getWip(db: Db): {
  stepId: number; stepName: string; capacity: number; waiting: number; inProgress: number; isBottleneck: boolean;
}[] {
  const rows = db.select().from(orders).all().filter((o) => o.status === 'ACTIVE');
  const occupied = new Set(rows.map((o) => o.currentStepId));
  const wip = listStations(db, { includeArchived: true }).filter((s) => s.active || occupied.has(s.id)).map((s) => ({
    stepId: s.id, stepName: s.name, capacity: s.capacity,
    waiting: rows.filter((o) => o.currentStepId === s.id && o.stage === 'WAITING').length,
    inProgress: rows.filter((o) => o.currentStepId === s.id && o.stage === 'IN_PROGRESS').length,
    isBottleneck: false,
  }));
  let best: (typeof wip)[number] | null = null;
  for (const w of wip) {
    if (w.waiting > 0 && (!best || (w.waiting + w.inProgress) / w.capacity > (best.waiting + best.inProgress) / best.capacity)) best = w;
  }
  if (best) best.isBottleneck = true;
  return wip;
}
