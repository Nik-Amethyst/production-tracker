'use server';

/** Lot hold actions (ADR-27). Same contract as `src/app/actions.ts`: a plain ActionResult, never a throw. */
import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { holdLot, releaseLot } from '@/modules/inventory';
import type { ActionResult } from '@/app/actions';
import { authorize } from '@/lib/session';

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const bad = (): ActionResult => ({ ok: false, error: 'Invalid request. Reload the page.' });

function run(label: string, command: () => Result<unknown>, message: string): ActionResult {
  try {
    const r = command();
    if (!r.ok) return { ok: false, error: r.error.message, ...(r.error.field === undefined ? {} : { field: r.error.field }) };
    revalidatePath('/', 'layout');
    return { ok: true, message };
  } catch (e) {
    console.error(`[lot action] ${label} failed`, e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}

export async function holdLotAction(resourceId: unknown, lot: unknown, reason: unknown): Promise<ActionResult> {
  if (!isId(resourceId) || typeof lot !== 'string') return bad();
  const a = await authorize('lots.hold');
  if (!a.ok) return { ok: false, error: a.error };
  return run('holdLot', () => holdLot(getDb(), { resourceId, lot, reason }, { actor: a.user.name, now: new Date() }),
    `Lot ${lot} is on hold`);
}

export async function releaseLotAction(resourceId: unknown, lot: unknown): Promise<ActionResult> {
  if (!isId(resourceId) || typeof lot !== 'string') return bad();
  const a = await authorize('lots.hold');
  if (!a.ok) return { ok: false, error: a.error };
  return run('releaseLot', () => releaseLot(getDb(), { resourceId, lot }, { actor: a.user.name, now: new Date() }),
    `Lot ${lot} released`);
}
