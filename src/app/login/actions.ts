'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb } from '@/shared/db/client';
import { signIn, signOut } from '@/modules/identity';
import { SESSION_COOKIE, setSessionCookie } from '@/lib/session';

export type SignInResult = { ok: true } | { ok: false; error: string };

export async function signInAction(username: unknown, password: unknown): Promise<SignInResult> {
  try {
    const r = signIn(getDb(), { username, password }, new Date());
    if (!r.ok) return { ok: false, error: r.error.message };
    await setSessionCookie(r.value.token, r.value.expiresAt);
    return { ok: true };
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
