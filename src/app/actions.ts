'use server';

/**
 * Server actions: the only write path from the UI. Each one normalises the browser-supplied
 * operator name, calls a module command with { actor, now }, revalidates every page on success
 * and returns a plain ActionResult — rule violations and unexpected errors alike come back as
 * data, never as a thrown error, so the client can always show a specific message.
 */
import { revalidatePath } from 'next/cache';
import { normaliseActor } from '@/shared/actor';
import { getDb } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { restock, type Line } from '@/modules/inventory';
import {
  cancelOrder, completeStep, createOrder, failInspection, startStep, type Ctx,
} from '@/modules/production';
import { seedDemo } from '@/seed/seed';

export type ActionResult =
  | { ok: true; message: string; code?: string }
  | { ok: false; error: string; field?: string; stale?: true };

/** The order changed or disappeared since the page was rendered: the caller's data is out of date. */
const STALE_CODES = new Set(['STALE_VERSION', 'NOT_FOUND']);

const UNEXPECTED = 'Something went wrong on the server. Try again.';

function ctx(actor: unknown): Ctx {
  return { actor: normaliseActor(actor), now: new Date() };
}

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** Run a command, map its Result to an ActionResult, revalidate on success, swallow throws. */
function run<T>(
  label: string, command: () => Result<T>, onOk: (value: T) => { message: string; code?: string },
): ActionResult {
  try {
    const r = command();
    if (!r.ok) {
      return {
        ok: false, error: r.error.message,
        ...(r.error.field === undefined ? {} : { field: r.error.field }),
        ...(STALE_CODES.has(r.error.code) ? { stale: true as const } : {}),
      };
    }
    revalidatePath('/', 'layout');
    return { ok: true, ...onOk(r.value) };
  } catch (e) {
    console.error(`[action] ${label} failed`, e);
    return { ok: false, error: UNEXPECTED };
  }
}

function badIds(...ids: unknown[]): ActionResult | null {
  return ids.every(isId) ? null : { ok: false, error: 'Invalid order reference. Reload the page.' };
}

export async function createOrderAction(input: unknown, actor: unknown): Promise<ActionResult> {
  return run('createOrder', () => createOrder(getDb(), input, ctx(actor)),
    ({ code }) => ({ message: `${code} created`, code }));
}

export async function startStepAction(orderId: number, version: number, actor: unknown): Promise<ActionResult> {
  return badIds(orderId, version) ?? run('startStep',
    () => startStep(getDb(), { orderId, version }, ctx(actor)),
    ({ code }) => ({ message: `${code} started`, code }));
}

export async function completeStepAction(
  orderId: number, version: number, actuals: Line[], actor: unknown,
): Promise<ActionResult> {
  return badIds(orderId, version) ?? run('completeStep',
    () => completeStep(getDb(), { orderId, version, actuals }, ctx(actor)),
    ({ code, finished }) => ({ message: finished ? `${code} finished` : `${code} step completed`, code }));
}

export async function failInspectionAction(
  orderId: number, version: number, actuals: Line[], reworkStepId: number, reason: string, actor: unknown,
): Promise<ActionResult> {
  return badIds(orderId, version, reworkStepId) ?? run('failInspection',
    () => failInspection(getDb(), { orderId, version, actuals, reworkStepId, reason }, ctx(actor)),
    ({ code }) => ({ message: `${code} sent to rework`, code }));
}

export async function cancelOrderAction(
  orderId: number, version: number, reason: string, actor: unknown,
): Promise<ActionResult> {
  return badIds(orderId, version) ?? run('cancelOrder',
    () => cancelOrder(getDb(), { orderId, version, reason }, ctx(actor)),
    ({ code }) => ({ message: `${code} cancelled`, code }));
}

export async function restockAction(
  resourceId: number, quantity: number, note: string, actor: unknown,
): Promise<ActionResult> {
  if (!isId(resourceId)) return { ok: false, error: 'Invalid resource reference. Reload the page.' };
  return run('restock',
    () => restock(getDb(), {
      resourceId, quantity, note: typeof note === 'string' && note.trim() !== '' ? note.trim() : undefined,
    }, ctx(actor)),
    () => ({ message: 'Restock recorded' }));
}

export async function resetDemoAction(): Promise<ActionResult> {
  try {
    seedDemo(getDb(), new Date());
    revalidatePath('/', 'layout');
    return { ok: true, message: 'Demo data reset' };
  } catch (e) {
    console.error('[action] resetDemo failed', e);
    return { ok: false, error: UNEXPECTED };
  }
}
