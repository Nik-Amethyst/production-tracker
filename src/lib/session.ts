import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb } from '@/shared/db/client';
import { can, isStaff, logSecurityEvent, refusal, userForSession, type Permission, type SessionUser } from '@/modules/identity';

/** Cookie that carries the session token (ADR-30). The middleware checks only that it is present. */
export const SESSION_COOKIE = 'session';

/** The signed-in user for this request, or null. Cached so a page and its layout look it up once. */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  try {
    return userForSession(getDb(), token, new Date());
  } catch (e) {
    // Fail closed (OWASP A10): if the lookup itself breaks, treat the request as signed out.
    console.error('[session] lookup failed', e);
    return null;
  }
});

/** For pages: the signed-in user, or a redirect to the login page. */
export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect('/login');
  return user;
}

/** For staff pages (the full and simple apps): a customer is sent to their portal (ADR-38). */
export async function requireStaff(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isStaff(user.role)) redirect('/portal');
  return user;
}

/** For portal pages: a signed-in customer account with its customer; staff go to their app. */
export async function requireCustomer(): Promise<SessionUser & { customerId: number }> {
  const user = await requireUser();
  if (user.role !== 'CUSTOMER') redirect('/');
  // A customer account always has its customer (userForSession refuses one without): never loop.
  if (user.customerId === null) redirect('/login');
  return { ...user, customerId: user.customerId };
}

/**
 * For server actions and route handlers: the user if they may do this, else the message to show.
 * The check runs on the server for every change, whatever the page showed.
 */
export async function authorize(
  permission: Permission,
): Promise<{ ok: true; user: SessionUser } | { ok: false; error: string }> {
  const user = await currentUser();
  if (!user) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (!can(user.role, permission)) {
    // The UI hides what a role cannot do, so a refusal here is a stale page or a crafted request:
    // worth a line in the security log (OWASP A09).
    try {
      logSecurityEvent(getDb(), { type: 'REFUSED', actor: user.username, detail: permission }, new Date());
    } catch (e) {
      console.error('[security] could not log refusal', e);
    }
    return { ok: false, error: refusal(user.role, permission) };
  }
  return { ok: true, user };
}

/** A browser that has signed in before (ADR-45): skips the sign-in cooldown for that user. */
export const DEVICE_COOKIE = 'device';

export async function deviceCookie(): Promise<string | undefined> {
  return (await cookies()).get(DEVICE_COOKIE)?.value;
}

export async function setDeviceCookie(token: string): Promise<void> {
  const secure = (await headers()).get('x-forwarded-proto') === 'https' || process.env.COOKIE_SECURE === 'true';
  (await cookies()).set(DEVICE_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 365 * 86_400 });
}

export async function setSessionCookie(token: string, expires: Date): Promise<void> {
  // Secure behind HTTPS (a proxy sets x-forwarded-proto); plain http on localhost still works.
  const secure = (await headers()).get('x-forwarded-proto') === 'https' || process.env.COOKIE_SECURE === 'true';
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', expires });
}

/**
 * authorize() shaped for server actions: the command ctx stamped with the user's name, or the
 * ActionResult-shaped refusal to return as is.
 */
export async function authCtx(
  permission: Permission,
): Promise<{ ctx: { actor: string; now: Date } } | { refused: { ok: false; error: string } }> {
  const a = await authorize(permission);
  return a.ok ? { ctx: { actor: a.user.name, now: new Date() } } : { refused: { ok: false, error: a.error } };
}
