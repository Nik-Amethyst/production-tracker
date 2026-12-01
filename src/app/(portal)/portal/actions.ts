'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import { localYmd } from '@/shared/dates';
import { approveStep, createCustomerOrder, getOrderByCode, requestChanges } from '@/modules/production';
import type { Result } from '@/shared/result';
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
    if (!r.ok) {
      // The customer comes from the session, not the form: a refusal about it means staff archived
      // this organisation, which the customer should hear in their own terms.
      if (r.error.field === 'customerId') return { ok: false, error: 'Your organisation can no longer place orders here. Contact the manufacturer.' };
      return { ok: false, error: r.error.message, ...(r.error.field ? { field: r.error.field } : {}) };
    }
    revalidatePath('/', 'layout');
    return { ok: true, code: r.value.code };
  } catch (e) {
    console.error('[action] placeOrder failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}

export type DecisionResult = { ok: true; message: string } | { ok: false; error: string; field?: string; stale?: true };

/**
 * ADR-43: the customer approves the step waiting for them, or asks for changes with a reason. Only
 * on their own orders: anyone else's code is answered like one that does not exist.
 */
export async function decideApprovalAction(
  code: string, version: number, decision: 'approve' | 'changes', text: string,
): Promise<DecisionResult> {
  const a = await authorize('portal.approve');
  if (!a.ok) return { ok: false, error: a.error };
  const { user } = a;
  if (typeof code !== 'string' || !Number.isSafeInteger(version) || (decision !== 'approve' && decision !== 'changes')) {
    return { ok: false, error: 'Invalid request. Reload the page.' };
  }
  try {
    const db = getDb();
    const now = new Date();
    const order = getOrderByCode(db, code, now);
    if (!order || user.customerId === null || order.customer?.id !== user.customerId || order.parent !== null) {
      return { ok: false, error: 'Order not found. Reload the page.', stale: true };
    }
    const ctx = { actor: user.name, now };
    const r: Result<{ code: string; step: string }> = decision === 'approve'
      ? approveStep(db, { orderId: order.id, version, note: text }, ctx)
      : requestChanges(db, { orderId: order.id, version, reason: text }, ctx);
    if (!r.ok) {
      return {
        ok: false, error: r.error.message, ...(r.error.field ? { field: r.error.field } : {}),
        ...(r.error.code === 'STALE_VERSION' ? { stale: true as const } : {}),
      };
    }
    revalidatePath('/', 'layout');
    return { ok: true, message: decision === 'approve' ? `${r.value.step} approved — ${r.value.code} moves on` : `Changes sent — ${r.value.code} goes back to ${r.value.step}` };
  } catch (e) {
    console.error('[action] decideApproval failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}
