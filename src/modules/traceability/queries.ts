import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '@/shared/db/client';
import { orderEvents } from './schema';
import type { EventType, OrderEvent } from './types';

function toEvent(r: typeof orderEvents.$inferSelect): OrderEvent {
  return { ...r, type: r.type as EventType, payload: (r.payload ?? {}) as Record<string, unknown> };
}

export function timeline(db: Db, orderId: number): OrderEvent[] {
  return db.select().from(orderEvents).where(eq(orderEvents.orderId, orderId))
    .orderBy(asc(orderEvents.id)).all().map(toEvent);
}

// Ordered by id (insertion order), not `at`: seeded history is back-dated.
export function recentActivity(db: Db, limit = 10): OrderEvent[] {
  return db.select().from(orderEvents).orderBy(desc(orderEvents.id)).limit(limit).all().map(toEvent);
}

export function eventsOfType(db: Db, orderId: number, type: EventType): OrderEvent[] {
  return db.select().from(orderEvents)
    .where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.type, type)))
    .orderBy(asc(orderEvents.id)).all().map(toEvent);
}

/** Does any event point at this production step (station id)? Used before deleting a station. */
/** Does any STARTED event name this person (ADR-32)? */
export function hasEventsForLabourer(db: Db | Tx, labourerId: number): boolean {
  return !!db.select({ id: orderEvents.id }).from(orderEvents)
    .where(and(eq(orderEvents.type, 'STARTED'), sql`json_extract(${orderEvents.payload}, '$.labourId') = ${labourerId}`)).get();
}

export function hasEventsForMachine(db: Db | Tx, machineId: number): boolean {
  return !!db.select({ id: orderEvents.id }).from(orderEvents)
    .where(and(eq(orderEvents.type, 'STARTED'), sql`json_extract(${orderEvents.payload}, '$.machineId') = ${machineId}`)).get();
}

export function hasEventsForStep(db: Db | Tx, stepId: number): boolean {
  return !!db.select({ id: orderEvents.id }).from(orderEvents).where(eq(orderEvents.stepId, stepId)).get();
}
