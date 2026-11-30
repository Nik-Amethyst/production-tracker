'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import { signIn } from '@/modules/identity';
import { setDeviceCookie, setSessionCookie } from '@/lib/session';
import { signUpCustomer } from '@/lib/customer-signup';
import { PORTAL_HOME } from '@/lib/home';

export type SignUpResult = { ok: true; home: string } | { ok: false; error: string; field?: string };

const FIELDS = ['organisation', 'name', 'username', 'email', 'phone', 'password'] as const;

/**
 * Public, like sign-in: anyone may sign up, and sign-up can only ever create a customer and its
 * CUSTOMER account (ADR-38), never staff. Then it signs them in, so they land on their portal.
 */
export async function signUpAction(input: unknown): Promise<SignUpResult> {
  const raw = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
  const form = Object.fromEntries(FIELDS.map((k) => [k, typeof raw[k] === 'string' ? raw[k] : ''])) as Record<(typeof FIELDS)[number], string>;
  try {
    const db = getDb();
    const now = new Date();
    const r = signUpCustomer(db, form, now);
    if (!r.ok) return { ok: false, error: r.error.message, ...(r.error.field ? { field: r.error.field } : {}) };
    const s = signIn(db, { username: form.username, password: form.password }, now);
    if (!s.ok) return { ok: false, error: s.error.message };
    await setSessionCookie(s.value.token, s.value.expiresAt);
    await setDeviceCookie(s.value.device);
    revalidatePath('/', 'layout');
    return { ok: true, home: PORTAL_HOME };
  } catch (e) {
    console.error('[action] signUp failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}
