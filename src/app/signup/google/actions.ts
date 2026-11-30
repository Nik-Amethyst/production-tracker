'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/shared/db/client';
import { signInWithGoogle } from '@/modules/identity';
import { setSessionCookie } from '@/lib/session';
import { signUpCustomerWithGoogle } from '@/lib/customer-signup';
import { GOOGLE_SIGN_UP_COOKIE } from '@/lib/google-oauth';
import { PORTAL_HOME } from '@/lib/home';
import type { SignUpResult } from '../actions';

/**
 * Finish a sign-up that started with Google (ADR-44). Public like sign-up, but it needs the cookie
 * the Google callback set: who signed in comes from there, never from the form.
 */
export async function googleSignUpAction(input: unknown): Promise<SignUpResult> {
  const raw = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
  const field = (k: string) => (typeof raw[k] === 'string' ? raw[k] : '');
  try {
    const jar = await cookies();
    const token = jar.get(GOOGLE_SIGN_UP_COOKIE)?.value;
    const db = getDb();
    const now = new Date();
    const r = signUpCustomerWithGoogle(db, { token, organisation: field('organisation'), name: field('name'), phone: field('phone') }, now);
    if (!r.ok) return { ok: false, error: r.error.message, ...(r.error.field ? { field: r.error.field } : {}) };
    jar.delete(GOOGLE_SIGN_UP_COOKIE);
    const s = signInWithGoogle(db, r.value.sub, now);
    if (!s.ok) return { ok: false, error: s.error.message };
    await setSessionCookie(s.value.token, s.value.expiresAt);
    revalidatePath('/', 'layout');
    return { ok: true, home: PORTAL_HOME };
  } catch (e) {
    console.error('[action] googleSignUp failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}
