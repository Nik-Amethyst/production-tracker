'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb } from '@/shared/db/client';
import { changeOwnPassword, signIn, signOut } from '@/modules/identity';
import { SESSION_COOKIE, currentUser, deviceCookie, setDeviceCookie, setSessionCookie } from '@/lib/session';
import { homeFor } from '@/lib/home';

export type SignInResult = { ok: true; home?: string } | { ok: false; error: string; field?: string };

export async function signInAction(username: unknown, password: unknown): Promise<SignInResult> {
  try {
    const r = signIn(getDb(), { username, password }, new Date(), await deviceCookie());
    if (!r.ok) return { ok: false, error: r.error.message };
    await setSessionCookie(r.value.token, r.value.expiresAt);
    await setDeviceCookie(r.value.device);
    return { ok: true, home: homeFor(r.value.user.role) };
  } catch (e) {
    console.error('[action] signIn failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}

export async function signOutAction(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) signOut(getDb(), token, new Date());
  jar.delete(SESSION_COOKIE);
  redirect('/login');
}

/** Any signed-in user, for themselves: keeps this session, ends their others. */
export async function changePasswordAction(current: unknown, next: unknown): Promise<SignInResult> {
  const user = await currentUser();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!user || !token) return { ok: false, error: 'Your session has ended. Sign in again.' };
  try {
    const r = changeOwnPassword(getDb(), { userId: user.id, currentToken: token, current, next }, new Date());
    return r.ok ? { ok: true } : { ok: false, error: r.error.message, ...(r.error.field ? { field: r.error.field } : {}) };
  } catch (e) {
    console.error('[action] changePassword failed', e);
    return { ok: false, error: 'Something went wrong on the server. Try again.' };
  }
}
