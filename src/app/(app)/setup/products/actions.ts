'use server';

/** Product server actions: header create/edit, archive, delete and saving a whole definition. */
import { revalidatePath } from 'next/cache';
import { normaliseActor } from '@/shared/actor';
import { getDb } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import * as catalog from '@/modules/catalog';
import * as production from '@/modules/production';
import type { ActionResult } from '@/app/actions';

const UNEXPECTED = 'Something went wrong on the server. Try again.';
const bad = (): ActionResult => ({ ok: false, error: 'Invalid request. Reload the page.' });
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function run<T>(label: string, command: () => Result<T>, message: string, code?: string): ActionResult {
  try {
    const r = command();
    if (!r.ok) {
      return {
        ok: false, error: r.error.message,
        ...(r.error.field === undefined ? {} : { field: r.error.field }),
        ...(r.error.code === 'STALE_VERSION' ? { stale: true as const } : {}),
      };
    }
    revalidatePath('/', 'layout');
    return { ok: true, message, ...(code === undefined ? {} : { code }) };
  } catch (e) {
    console.error(`[product action] ${label} failed`, e);
    return { ok: false, error: UNEXPECTED };
  }
}

/** Create (no id) or edit the header (id). Create returns the new code so the caller can open the editor. */
export async function saveProductAction(input: unknown, actor: unknown): Promise<ActionResult> {
  if (!isRecord(input)) return bad();
  const ctx = { actor: normaliseActor(actor), now: new Date() };
  if (input.id !== undefined && input.id !== null && input.id !== '') {
    const id = Number(input.id);
    if (!isId(id)) return bad();
    return run('updateProduct', () => catalog.updateProduct(getDb(), { id, name: text(input.name), description: text(input.description) }, ctx), 'Product saved');
  }
  const code = text(input.code).trim().toUpperCase();
  return run('createProduct', () => catalog.createProduct(getDb(), { code: text(input.code), name: text(input.name), description: text(input.description) }, ctx),
    'Product created', code);
}

export async function setProductActiveAction(id: number, active: boolean): Promise<ActionResult> {
  if (!isId(id)) return bad();
  return run('setProductActive', () => catalog.setProductActive(getDb(), { id, active }, { actor: null, now: new Date() }),
    active ? 'Product restored' : 'Product archived');
}

export async function deleteProductAction(id: number): Promise<ActionResult> {
  if (!isId(id)) return bad();
  return run('deleteProduct', () => {
    const db = getDb();
    return catalog.deleteProduct(db, { id }, (pid) => production.isProductUsed(db, pid));
  }, 'Product deleted');
}

/** Save the whole SOP + BOM against the revision the editor loaded. */
export async function saveDefinitionAction(
  id: number, revision: number, definition: unknown, actor: unknown,
): Promise<ActionResult> {
  if (!isId(id) || !isId(revision) || !isRecord(definition)) return bad();
  const ctx = { actor: normaliseActor(actor), now: new Date() };
  return run('saveDefinition', () => catalog.saveDefinition(getDb(), {
    id, revision, definition: definition as catalog.ProductDefinition,
  }, ctx), 'Definition saved');
}
