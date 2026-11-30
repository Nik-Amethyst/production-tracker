import type { Db } from '@/shared/db/client';
import { listCustomerOrders, listOrders, type OrderCard, type OrderFilter } from '@/modules/production';
import { orderHealth, type Health } from '@/lib/order-health';

/** One thing the customer ordered: a customer order (ADR-41), or an order the factory entered for them. */
export type PortalOrder = {
  code: string; caseRef: string; dueDate: string; status: OrderCard['status']; health: Health; items: OrderCard[];
};

/**
 * The customer's orders as they think of them, newest first: one per customer order that has an
 * item matching `filter`, then the orders staff entered for them without one (a single item each).
 */
export function portalOrders(db: Db, customerId: number, now: Date, filter: OrderFilter = {}): PortalOrder[] {
  const matching = listOrders(db, filter, now).filter((o) => o.customer?.id === customerId);
  const hit = new Set(matching.map((o) => o.customerOrder?.code).filter(Boolean));
  return [
    ...listCustomerOrders(db, customerId, now).filter((c) => hit.has(c.code)).map((c) => ({
      code: c.code, caseRef: c.caseRef, dueDate: c.dueDate, status: c.status, health: orderHealth(c.items), items: c.items,
    })),
    ...matching.filter((o) => !o.customerOrder).map((o) => ({
      code: o.code, caseRef: o.caseRef, dueDate: o.dueDate, status: o.status, health: orderHealth([o]), items: [o],
    })),
  ];
}

/** "Cranial plate × 2, Knee cutting guide × 3": what an order is, for a title or a line. */
export function itemsText(items: OrderCard[]): string {
  return items.map((o) => `${o.product} × ${o.quantity}`).join(', ');
}

/** "Case LSMC-77", but not "Case CASE-2611-08" when the clinic's own reference already says so. */
export function caseLabel(ref: string): string {
  const r = ref.trim();
  return /^case\b|^case-/i.test(r) ? r : `Case ${r}`;
}
