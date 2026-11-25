import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { timeline } from '@/modules/traceability';
import { orders, recipeLines, steps } from './schema';
import type { OrderStatus, Priority, Stage, StepDef } from './domain/machine';
import { compareForColumn, isAtRisk, isLate } from './domain/status';

export type StepInfo = Omit<StepDef, 'recipe'> & { description: string | null };

export type OrderCard = {
  id: number; code: string; product: string; caseRef: string; quantity: number; priority: Priority;
  dueDate: string; reworkCount: number; version: number; stage: Stage | null; status: OrderStatus;
  stepId: number | null; stepName: string | null; late: boolean; atRisk: boolean;
};
export type BoardColumn = { step: StepInfo; inProgress: OrderCard[]; waiting: OrderCard[]; atCapacity: boolean };
export type OrderFilter = { q?: string; status?: OrderStatus; stepId?: number; priority?: Priority; late?: boolean; atRisk?: boolean };

type StepRow = typeof steps.$inferSelect;

function toInfo(s: StepRow): StepInfo {
  return {
    id: s.id, code: s.code, name: s.name, sequence: s.sequence, capacity: s.capacity,
    isInspection: s.isInspection, description: s.description,
  };
}

function loadInfos(db: Db): StepInfo[] {
  return db.select().from(steps).orderBy(asc(steps.sequence)).all().map(toInfo);
}

function loadCards(db: Db, now: Date): OrderCard[] {
  const infos = loadInfos(db);
  const byId = new Map(infos.map((s) => [s.id, s]));
  return db.select().from(orders).all().map((o) => {
    const step = o.currentStepId === null ? undefined : byId.get(o.currentStepId);
    const status = o.status as OrderStatus;
    return {
      id: o.id, code: o.code, product: o.product, caseRef: o.caseRef, quantity: o.quantity,
      priority: o.priority as Priority, dueDate: o.dueDate, reworkCount: o.reworkCount, version: o.version,
      stage: o.stage as Stage | null, status, stepId: o.currentStepId, stepName: step?.name ?? null,
      late: isLate({ status, dueDate: o.dueDate }, now),
      atRisk: isAtRisk({ status, dueDate: o.dueDate, stepSequence: step?.sequence ?? null }, now, infos.length),
    };
  });
}

export function getBoard(db: Db, now: Date): BoardColumn[] {
  const active = loadCards(db, now).filter((o) => o.status === 'ACTIVE').sort(compareForColumn);
  return loadInfos(db).map((step) => {
    const here = active.filter((o) => o.stepId === step.id);
    const inProgress = here.filter((o) => o.stage === 'IN_PROGRESS');
    return {
      step, inProgress, waiting: here.filter((o) => o.stage === 'WAITING'),
      atCapacity: inProgress.length >= step.capacity,
    };
  });
}

export function getOrderByCode(db: Db, code: string, now: Date): OrderCard | null {
  const want = code.trim().toLowerCase();
  return loadCards(db, now).find((o) => o.code.toLowerCase() === want) ?? null;
}

export function getOrderProgress(
  db: Db, orderId: number,
): { step: StepInfo; state: 'done' | 'current' | 'upcoming'; visits: number }[] {
  const order = db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order) return [];
  const infos = loadInfos(db);
  const current = infos.find((s) => s.id === order.currentStepId);
  const started = timeline(db, orderId).filter((e) => e.type === 'STARTED');
  return infos.map((step) => {
    let state: 'done' | 'current' | 'upcoming';
    if (order.status === 'COMPLETED') state = 'done';
    else if (!current) state = 'upcoming';
    else if (step.sequence < current.sequence) state = 'done';
    else state = step.id === current.id ? 'current' : 'upcoming';
    return { step, state, visits: started.filter((e) => e.stepId === step.id).length };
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

function loadDefs(db: Db): (StepDef & { description: string | null })[] {
  const lines = db.select().from(recipeLines).orderBy(asc(recipeLines.id)).all();
  return db.select().from(steps).orderBy(asc(steps.sequence)).all().map((s) => ({
    ...toInfo(s),
    recipe: lines.filter((l) => l.stepId === s.id)
      .map((l) => ({ resourceId: l.resourceId, quantityPerUnit: l.quantityPerUnit })),
  }));
}

export function getWorkflow(db: Db): (StepDef & { description: string | null })[] {
  return loadDefs(db);
}

export function getStepRecipe(db: Db, stepId: number): StepDef {
  const s = loadDefs(db).find((x) => x.id === stepId);
  if (!s) throw new Error(`Step ${stepId} not found`);
  return s;
}

export function getKpis(db: Db, now: Date) {
  const cards = loadCards(db, now);
  const n = (s: OrderStatus) => cards.filter((o) => o.status === s).length;
  return {
    active: n('ACTIVE'), completed: n('COMPLETED'), cancelled: n('CANCELLED'),
    late: cards.filter((o) => o.late).length, atRisk: cards.filter((o) => o.atRisk).length,
  };
}

export function getWip(db: Db): {
  stepId: number; stepName: string; capacity: number; waiting: number; inProgress: number; isBottleneck: boolean;
}[] {
  const rows = db.select().from(orders).all().filter((o) => o.status === 'ACTIVE');
  const wip = loadInfos(db).map((s) => ({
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
