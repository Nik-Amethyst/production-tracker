import { asc, inArray } from 'drizzle-orm';
import { listStations } from '@/modules/catalog';
import type { Db, Tx } from '@/shared/db/client';
import { orderOperationLines, orderOperations } from './schema';
import { capacityOf } from './capacity';
import type { StepDef } from './domain/machine';

/** One operation of an order's copied route, as the engine sees it, plus its instructions. */
export type RouteStep = StepDef & { instructions: string };

/**
 * The copied routes of the given orders (all orders when `orderIds` is omitted), by order id,
 * each in sequence. Name, inspection flag and recipe come from the copy; code and capacity from
 * the station as it is now (capacity belongs to the station; codes never change).
 */
export function loadRoutes(db: Db | Tx, orderIds?: number[]): Map<number, RouteStep[]> {
  const out = new Map<number, RouteStep[]>();
  if (orderIds && orderIds.length === 0) return out;
  const ops = (orderIds
    ? db.select().from(orderOperations).where(inArray(orderOperations.orderId, orderIds))
    : db.select().from(orderOperations)
  ).orderBy(asc(orderOperations.orderId), asc(orderOperations.sequence)).all();
  if (ops.length === 0) return out;
  const lines = (orderIds
    ? db.select().from(orderOperationLines).where(inArray(orderOperationLines.operationId, ops.map((o) => o.id)))
    : db.select().from(orderOperationLines)
  ).orderBy(asc(orderOperationLines.id)).all();
  const byOp = new Map<number, RouteStep['recipe']>();
  for (const l of lines) {
    const list = byOp.get(l.operationId) ?? [];
    list.push({ resourceId: l.resourceId, quantityPerUnit: l.quantityPerUnit });
    byOp.set(l.operationId, list);
  }
  const stations = new Map(listStations(db, { includeArchived: true }).map((s) => [s.id, s]));
  const caps = new Map<number, number | null>();
  const cap = (id: number) => {
    if (!caps.has(id)) { const s = stations.get(id); caps.set(id, s ? capacityOf(db, s) : 1); }
    return caps.get(id)!;
  };
  for (const o of ops) {
    const s = stations.get(o.stationId);
    const step: RouteStep = {
      id: o.id, stationId: o.stationId, code: s?.code ?? '', name: o.stationName, sequence: o.sequence,
      capacity: cap(o.stationId), isInspection: o.isInspection, needsApproval: o.needsApproval, recipe: byOp.get(o.id) ?? [],
      instructions: o.instructions,
    };
    const list = out.get(o.orderId) ?? [];
    list.push(step);
    out.set(o.orderId, list);
  }
  return out;
}

/** One order's copied route, in sequence (empty for an unknown order). */
export function loadRoute(db: Db | Tx, orderId: number): RouteStep[] {
  return loadRoutes(db, [orderId]).get(orderId) ?? [];
}

