'use server';

/**
 * Server actions: the only write path from the UI. Each one checks the signed-in user's role
 * (ADR-30), calls a module command with { actor: user.name, now }, revalidates every page on success
 * and returns a plain ActionResult — rule violations and unexpected errors alike come back as
 * data, never as a thrown error, so the client can always show a specific message.
 */
import { revalidatePath } from 'next/cache';
import { getDb, getDbFor, openDbKey, setOpenDbKey, hasWorkspaces, type DbKey } from '@/shared/db/client';
import type { Result, RuleViolation } from '@/shared/result';
import type { Line } from '@/modules/inventory';
import {
  approveStep, cancelOrder, shipCustomerOrder, checkOrderMaterials, createCustomerOrder, itemsShortages, requestChanges, completeStep, createOrder, createOrderSchema, failInspection, isAtInspection, startStep,
  type Ctx, type Shortage,
} from '@/modules/production';
import { prepareWorkspace, seedDemo } from '@/seed/seed';
import { DATASETS } from '@/seed/datasets';
import { DEFAULT_DATASET, isDatasetKey } from '@/seed/dataset-options';
import { authorize, setSessionCookie } from '@/lib/session';
import type { Permission, SessionUser } from '@/modules/identity';
import { openSessionAs } from '@/modules/identity';

export type ActionResult =
  | { ok: true; message: string; code?: string }
  | {
    ok: false; error: string; field?: string; stale?: true; saved?: true;
    /** Create order only: the materials it would be short of, for the "create anyway?" prompt. */
    shortages?: Shortage[];
  };

/** The order changed or disappeared since the page was rendered: the caller's data is out of date. */
const STALE_CODES = new Set(['STALE_VERSION', 'NOT_FOUND']);

const UNEXPECTED = 'Something went wrong on the server. Try again.';

function ctx(user: SessionUser): Ctx {
  return { actor: user.name, now: new Date() };
}

/** Run `then` as the signed-in user if their role has the permission; otherwise say why not. */
async function as(permission: Permission, then: (user: SessionUser) => ActionResult): Promise<ActionResult> {
  const a = await authorize(permission);
  return a.ok ? then(a.user) : { ok: false, error: a.error };
}

/** Inspection steps belong to QA, the others to operators; admin may run both. */
const stepPermission = (orderId: number): Permission =>
  isAtInspection(getDb(), orderId) ? 'inspection.decide' : 'steps.run';

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** Run a command, map its Result to an ActionResult, revalidate on success, swallow throws. */
function run<T>(
  label: string, command: () => Result<T>, onOk: (value: T) => { message: string; code?: string },
  onRefused?: (v: RuleViolation) => { shortages?: Shortage[] },
): ActionResult {
  try {
    const r = command();
    if (!r.ok) {
      return {
        ok: false, error: r.error.message,
        ...(r.error.field === undefined ? {} : { field: r.error.field }),
        ...(STALE_CODES.has(r.error.code) ? { stale: true as const } : {}),
        ...onRefused?.(r.error),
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

export async function createOrderAction(input: unknown): Promise<ActionResult> {
  // Several products (ADR-47): one customer order CO-… with an order per product, as the portal makes.
  if (typeof input === 'object' && input !== null && Array.isArray((input as { items?: unknown }).items)
    && (input as { items: unknown[] }).items.length > 1) {
    const many = input as Record<string, unknown>;
    return as('orders.manage', (user) => run('createCustomerOrder', () => createCustomerOrder(getDb(), {
      ...many, acceptShortage: many.acceptShortage === true,
    }, ctx(user)),
    ({ code, orders }) => ({ message: `${code} created — ${orders.map((o) => o.code).join(', ')}`, code }),
    (v) => {
      if (v.code !== 'MATERIAL_SHORT') return {};
      const items = (many.items as { productId: unknown; quantity: unknown }[])
        .map((it) => ({ productId: Number(it.productId), quantity: Number(it.quantity) }))
        .filter((it) => Number.isSafeInteger(it.productId) && Number.isSafeInteger(it.quantity) && it.quantity > 0);
      return { shortages: itemsShortages(getDb(), items) };
    }));
  }
  return as('orders.manage', (user) => run('createOrder', () => createOrder(getDb(), input, ctx(user)),
    ({ code }) => ({ message: `${code} created`, code }),
    // MATERIAL_SHORT: list each material so the form can ask whether to create it anyway.
    (v) => {
      if (v.code !== 'MATERIAL_SHORT') return {};
      const parsed = createOrderSchema.safeParse(input);
      return parsed.success ? { shortages: checkOrderMaterials(getDb(), parsed.data.productId, parsed.data.quantity) } : {};
    }));
}

/** Start the order's current step with the person doing it (ADR-32). */
export async function startStepAction(
  orderId: number, version: number, labourId: number, machineId: number | null = null,
): Promise<ActionResult> {
  return badIds(orderId, version) ?? as(stepPermission(orderId), (user) => run('startStep',
    () => startStep(getDb(), { orderId, version, labourId, machineId }, ctx(user)),
    ({ code, labour, machine }) => ({ message: `${code} started — ${labour}${machine ? ` on ${machine}` : ''}`, code })));
}

export async function completeStepAction(
  orderId: number, version: number, actuals: Line[],
): Promise<ActionResult> {
  return badIds(orderId, version) ?? as(stepPermission(orderId), (user) => run('completeStep',
    () => completeStep(getDb(), { orderId, version, actuals }, ctx(user)),
    ({ code, finished, awaitingApproval }) => ({
      message: finished ? `${code} finished` : awaitingApproval ? `${code} sent to the customer for approval` : `${code} step completed`, code,
    })));
}

export async function failInspectionAction(
  orderId: number, version: number, actuals: Line[], reworkOperationId: number, reason: string,
): Promise<ActionResult> {
  return badIds(orderId, version, reworkOperationId) ?? as('inspection.decide', (user) => run('failInspection',
    () => failInspection(getDb(), { orderId, version, actuals, reworkOperationId, reason }, ctx(user)),
    ({ code }) => ({ message: `${code} sent to rework`, code })));
}

export async function cancelOrderAction(
  orderId: number, version: number, reason: string,
): Promise<ActionResult> {
  return badIds(orderId, version) ?? as('orders.manage', (user) => run('cancelOrder',
    () => cancelOrder(getDb(), { orderId, version, reason }, ctx(user)),
    ({ code }) => ({ message: `${code} cancelled`, code })));
}

/** ADR-50: ship a customer order once every item is finished. Planners and admins. */
export async function shipCustomerOrderAction(code: unknown, reference: unknown): Promise<ActionResult> {
  if (typeof code !== 'string' || !/^CO-\d{1,8}$/i.test(code.trim())) return { ok: false, error: 'Invalid order. Reload the page.' };
  return as('orders.manage', (user) => run('shipCustomerOrder',
    () => shipCustomerOrder(getDb(), { code, reference: typeof reference === 'string' ? reference : '' }, ctx(user)),
    (v) => ({ message: `${v.code} shipped`, code: v.code })));
}

/**
 * ADR-43: staff record the customer's answer when it came by email or phone. Approve needs a note
 * saying how it was given; changes need the reason. Planners and admins, like other order changes.
 */
export async function recordApprovalAction(
  orderId: number, version: number, decision: 'approve' | 'changes', text: string,
): Promise<ActionResult> {
  if (decision !== 'approve' && decision !== 'changes') return { ok: false, error: 'Invalid decision. Reload the page.' };
  return badIds(orderId, version) ?? as('orders.manage', (user) => decision === 'approve'
    ? run('recordApproval', () => approveStep(getDb(), { orderId, version, note: text, onBehalf: true }, ctx(user)),
      ({ code, step }) => ({ message: `${step} approved for ${code}`, code }))
    : run('recordChanges', () => requestChanges(getDb(), { orderId, version, reason: text, onBehalf: true }, ctx(user)),
      ({ code, step }) => ({ message: `${code} back to ${step}`, code })));
}

/**
 * Load a demo data set into the demo database (ADR-51), replacing what it held, and make it the
 * open one (ADR-53); none given = classic.
 */
export async function resetDemoAction(dataset: unknown = DEFAULT_DATASET): Promise<ActionResult> {
  const a = await authorize('demo.reset');
  if (!a.ok) return { ok: false, error: a.error };
  if (!isDatasetKey(dataset)) return { ok: false, error: 'Unknown demo data set. Reload the page.' };
  try {
    seedDemo(getDbFor('demo'), new Date(), dataset);
    await switchTo('demo', a.user);
    revalidatePath('/', 'layout');
    return { ok: true, message: `Demo data loaded: ${DATASETS[dataset].label}` };
  } catch (e) {
    console.error('[action] resetDemo failed', e);
    return { ok: false, error: UNEXPECTED };
  }
}

const WORKSPACE_LABEL: Record<Exclude<DbKey, 'demo'>, string> = {
  'workspace-1': 'Workspace 1', 'workspace-2': 'Workspace 2', 'workspace-3': 'Workspace 3',
};

/**
 * Open one of the three workspaces (ADR-53): an empty factory the interviewer builds and keeps.
 * Its data stays when switching away; with `empty`, it starts over first.
 */
export async function openWorkspaceAction(workspace: unknown, empty: unknown = false): Promise<ActionResult> {
  const a = await authorize('demo.reset');
  if (!a.ok) return { ok: false, error: a.error };
  if (typeof workspace !== 'string' || !Object.hasOwn(WORKSPACE_LABEL, workspace) || typeof empty !== 'boolean') {
    return { ok: false, error: 'Unknown workspace. Reload the page.' };
  }
  if (!hasWorkspaces()) return { ok: false, error: 'Workspaces need a database file; this instance runs in memory.' };
  const key = workspace as Exclude<DbKey, 'demo'>;
  try {
    prepareWorkspace(getDbFor(key), new Date(), empty);
    await switchTo(key, a.user);
    revalidatePath('/', 'layout');
    return { ok: true, message: `${empty ? 'Emptied and opened' : 'Opened'} ${WORKSPACE_LABEL[key]}` };
  } catch (e) {
    console.error('[action] openWorkspace failed', e);
    return { ok: false, error: UNEXPECTED };
  }
}

/** Make `key` the open database and sign this admin in there, so switching does not sign them out. */
async function switchTo(key: DbKey, user: SessionUser): Promise<void> {
  if (openDbKey() === key) return;
  const opened = openSessionAs(getDbFor(key), user.username, new Date());
  if (!opened) throw new Error(`no staff account to sign in with in ${key}`);
  setOpenDbKey(key);
  await setSessionCookie(opened.token, opened.expiresAt);
}
