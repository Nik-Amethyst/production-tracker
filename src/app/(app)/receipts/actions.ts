'use server';

/**
 * Receipt server actions. Same contract as `src/app/actions.ts`: a plain ActionResult, never a
 * throw; STALE_VERSION and NOT_FOUND carry `stale` so the editor refreshes itself.
 */
import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import { err, type Result } from '@/shared/result';
import * as inventory from '@/modules/inventory';
import * as purchasing from '@/modules/purchasing';
import type { ActionResult } from '@/app/actions';
import { authCtx } from '@/lib/session';

const UNEXPECTED = 'Something went wrong on the server. Try again.';
const STALE_CODES = new Set(['STALE_VERSION', 'NOT_FOUND']);

type Raw = Record<string, unknown>;
const isRecord = (x: unknown): x is Raw => typeof x === 'object' && x !== null;
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const bad = (): ActionResult => ({ ok: false, error: 'Invalid request. Reload the page.' });
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Form text to a number; blank/absent is undefined so the service words the "required" message. */
function num(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  return Number(v);
}

function run<T>(
  label: string, command: () => Result<T>, onOk: (value: T) => { message: string; code?: string },
  revalidate = true,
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
    if (revalidate) revalidatePath('/', 'layout');
    return { ok: true, ...onOk(r.value) };
  } catch (e) {
    console.error(`[receipt action] ${label} failed`, e);
    return { ok: false, error: UNEXPECTED };
  }
}

/** Loosely typed on purpose: the service's schema is the validator and words every message. */
function toInput(input: Raw): Partial<purchasing.ReceiptInput> {
  return {
    supplier: text(input.supplier), supplierRef: text(input.supplierRef),
    receivedDate: text(input.receivedDate), note: text(input.note),
    lines: Array.isArray(input.lines)
      ? (input.lines.map((l: unknown) => {
          const r = isRecord(l) ? l : {};
          return {
            resourceId: num(r.resourceId), quantity: num(r.quantity), uomId: num(r.uomId), lot: text(r.lot), expiresOn: text(r.expiresOn),
            serials: text(r.serials),
          };
        }) as never)
      : (input.lines as never),
  };
}

/** A new draft: supplier and date plus one line for the chosen material (1 in its stock unit). */
export async function createReceiptAction(input: unknown): Promise<ActionResult> {
  if (!isRecord(input)) return bad();
  const auth = await authCtx('receipts.manage');
  if ('refused' in auth) return auth.refused;
  const { ctx } = auth;
  const resourceId = num(input.resourceId);
  return run('createReceipt', () => {
    const db = getDb();
    const material = resourceId === undefined ? undefined : inventory.listResources(db).find((r) => r.id === resourceId);
    if (!material || (material.kind !== 'MATERIAL' && material.kind !== 'PRODUCT')) return err('INVALID_INPUT', 'Choose a material', 'resourceId');
    return purchasing.createReceipt(db, {
      supplier: text(input.supplier), supplierRef: '', receivedDate: text(input.receivedDate), note: '',
      lines: [{ resourceId: material.id, quantity: 1, uomId: material.uomId, lot: '' }],
    }, ctx);
  }, (v) => ({ message: `${v.code} created`, code: v.code }));
}

export async function saveReceiptAction(id: unknown, version: unknown, input: unknown): Promise<ActionResult> {
  if (!isId(id) || !isId(version) || !isRecord(input)) return bad();
  const auth = await authCtx('receipts.manage');
  if ('refused' in auth) return auth.refused;
  const { ctx } = auth;
  return run('updateReceipt', () => purchasing.updateReceipt(getDb(), { id, version, ...toInput(input) }, ctx),
    () => ({ message: 'Receipt saved' }));
}

/** Save the edits, then post. Two commands: a failed post leaves the saved draft for the user to fix. */
export async function postReceiptAction(id: unknown, version: unknown, input: unknown): Promise<ActionResult> {
  if (!isId(id) || !isId(version) || !isRecord(input)) return bad();
  const auth = await authCtx('receipts.manage');
  if ('refused' in auth) return auth.refused;
  const { ctx } = auth;
  // No revalidation after the save: the page would remount the editor (key = version) and wipe the
  // error shown if the post then fails. The post's own success revalidates.
  const saved = run('updateReceipt', () => purchasing.updateReceipt(getDb(), { id, version, ...toInput(input) }, ctx),
    () => ({ message: 'Receipt saved' }), false);
  if (!saved.ok) return saved;
  const holdForInspection = input.holdForInspection === true;
  const posted = run('postReceipt', () => purchasing.postReceipt(getDb(), { id, version: version + 1, holdForInspection }, ctx),
    () => ({ message: holdForInspection ? 'Receipt posted, lots on hold for inspection' : 'Receipt posted' }));
  // The save went through (version + 1) even though the post failed: tell the editor so it keeps
  // the right version instead of reporting a false stale draft on its next Save or Post.
  return posted.ok ? posted : { ...posted, saved: true };
}

export async function cancelReceiptAction(id: unknown, version: unknown): Promise<ActionResult> {
  if (!isId(id) || !isId(version)) return bad();
  const auth = await authCtx('receipts.manage');
  if ('refused' in auth) return auth.refused;
  const { ctx } = auth;
  return run('cancelReceipt', () => purchasing.cancelReceipt(getDb(), { id, version }, ctx),
    () => ({ message: 'Receipt cancelled' }));
}

/** Stock quantity each line would post (null: not convertible or not a valid quantity). Read-only. */
export async function previewLinesAction(lines: unknown): Promise<(number | null)[]> {
  // Read-only, but still a public POST endpoint: only for those who can edit receipts (A01).
  if ('refused' in (await authCtx('receipts.manage'))) return [];
  if (!Array.isArray(lines)) return [];
  try {
    const db = getDb();
    return lines.slice(0, 200).map((l: unknown) => {
      const r = isRecord(l) ? l : {};
      const resourceId = num(r.resourceId);
      const uomId = num(r.uomId);
      const quantity = num(r.quantity);
      if (!isId(resourceId) || !isId(uomId) || quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) return null;
      const stock = inventory.getResourcesByIds(db, [resourceId])[0];
      if (!stock) return null;
      const c = inventory.convert(db, quantity, uomId, stock.uomId, resourceId);
      return c.ok ? c.value : null;
    });
  } catch (e) {
    console.error('[receipt action] preview failed', e);
    return lines.map(() => null);
  }
}
