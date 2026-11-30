'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import { localYmd } from '@/shared/dates';
import { createCustomerOrder } from '@/modules/production';
import { authorize } from '@/lib/session';

export type PortalResult = { ok: true; code: string } | { ok: false; error: string; field?: string };

/**
 * A customer places an order of one or more items for their own organisation (ADR-38, ADR-41). The customer comes from the
 * session, never the form, so one customer cannot order for another. Customer orders are normal
 * priority; a material shortage is accepted (planners see "Material out of stock"), so stock
 * levels are never shown to a customer.
 */
export async function placeOrderAction(input: unknown): Promise<PortalResult> {
  const a = await authorize('portal.order');
  if (!a.ok) return { ok: false, error: a.error };
  const { user } = a;
  if (user.customerId === null) return { ok: false, error: 'Only a customer account can place orders here.' };
  const raw = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
  const now = new Date();
  if (typeof raw.dueDate === 'string' && raw.dueDate !== '' && raw.dueDate < localYmd(now)) {
    return { ok: false, error: 'Choose a due date from today on', field: 'dueDate' };
  }
  try {
    // One customer order of one or more items (ADR-41); each item becomes its own production order.
    const r = createCustomerOrder(getDb(), {
      customerId: user.customerId, caseRef: raw.caseRef ?? '', dueDate: raw.dueDate, items: raw.items,
    }, { actor: user.name, now });
    if (!r.ok) return { ok: false, error: r.error.message, ...(r.error.field ? { field: r.error.field } : {}) };
    revalidatePath('/', 'layout');
    return { ok: true, code: r.value.code };
  } catch (e) {
    console.error('[action] placeOrder failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}
