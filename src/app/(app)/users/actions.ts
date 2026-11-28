'use server';

/** User admin actions (ADR-30): admin only. Same contract as `src/app/actions.ts`. */
import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { createUser, deleteUser, setUserActive, updateUser } from '@/modules/identity';
import { authorize } from '@/lib/session';
import type { ActionResult } from '@/app/actions';

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const bad = (): ActionResult => ({ ok: false, error: 'Invalid request. Reload the page.' });

function run(label: string, command: () => Result<unknown>, message: string): ActionResult {
  try {
    const r = command();
    if (!r.ok) {
      return {
        ok: false, error: r.error.message, ...(r.error.field === undefined ? {} : { field: r.error.field }),
        // Another admin saved this user since the form opened (ADR-33).
        ...(r.error.code === 'STALE_VERSION' || r.error.code === 'NOT_FOUND' ? { stale: true as const } : {}),
      };
    }
    revalidatePath('/', 'layout');
    return { ok: true, message };
  } catch (e) {
    console.error(`[user action] ${label} failed`, e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}

/** Create when there is no id; otherwise edit. A blank password on edit keeps the current one. */
export async function saveUserAction(input: unknown): Promise<ActionResult> {
  const a = await authorize('users.manage');
  if (!a.ok) return { ok: false, error: a.error };
  if (typeof input !== 'object' || input === null) return bad();
  const i = input as Record<string, unknown>;
  const fields = { name: text(i.name), role: text(i.role), password: text(i.password) };
  if (i.id === undefined || i.id === '') {
    return run('createUser', () => createUser(getDb(), { username: text(i.username), ...fields }, new Date(), a.user),
      `User ${text(i.username).trim().toLowerCase()} created`);
  }
  const id = Number(i.id);
  if (!isId(id) || !isId(i.version)) return bad();
  const version = i.version;
  return run('updateUser', () => updateUser(getDb(), { id, ...fields, version }, a.user), 'User saved');
}

export async function setUserActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const a = await authorize('users.manage');
  if (!a.ok) return { ok: false, error: a.error };
  if (!isId(id) || typeof active !== 'boolean') return bad();
  return run('setUserActive', () => setUserActive(getDb(), { id, active }, a.user),
    active ? 'User reactivated' : 'User deactivated and signed out');
}

export async function deleteUserAction(id: number): Promise<ActionResult> {
  const a = await authorize('users.manage');
  if (!a.ok) return { ok: false, error: a.error };
  if (!isId(id)) return bad();
  return run('deleteUser', () => deleteUser(getDb(), id, a.user), 'User deleted');
}
