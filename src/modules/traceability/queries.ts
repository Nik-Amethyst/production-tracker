import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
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
