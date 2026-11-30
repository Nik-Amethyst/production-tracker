import { randomBytes } from 'node:crypto';
import { and, eq, gt, lte } from 'drizzle-orm';
import { googleSignUps, users } from './schema';
import { hashPassword } from './password';
import { logSecurityEvent } from './audit';
import { displayNameSchema, hashToken, openSession, type OpenedSession } from './service';
import { err, ok, type Result } from '@/shared/result';
import type { Db, Tx } from '@/shared/db/client';

/**
 * Sign-in with Google for customers (ADR-44). Google has already proven who the person is (the app
 * layer checked the ID token); this module decides which account, if any, that person is.
 */
export type GoogleIdentity = { sub: string; email: string; name: string };

/** How long a Google sign-in may wait for the person to name their hospital. */
export const GOOGLE_SIGN_UP_MINUTES = 15;

/**
 * The account linked to this Google account, signed in. NOT_FOUND when none is linked (the caller
 * offers sign-up); NOT_ACTIVE when an admin deactivated it. Only customer accounts are ever linked.
 */
export function signInWithGoogle(db: Db, sub: string, now: Date): Result<OpenedSession> {
  const u = db.select().from(users).where(eq(users.googleSub, sub)).get();
  if (!u) return err('NOT_FOUND', 'No account uses this Google account yet.');
  const opened = u.role === 'CUSTOMER' ? openSession(db, u, now, (still) => still.googleSub === sub, 'Google') : null;
  if (!opened) {
    logSecurityEvent(db, { type: 'SIGN_IN_FAILED', actor: u.username, detail: 'Google: deactivated user' }, now);
    return err('NOT_ACTIVE', 'This account is turned off. Ask the manufacturer to turn it back on.');
  }
  return ok(opened);
}

/** Keep who Google says they are while they finish signing up; the token goes in a cookie. */
export function startGoogleSignUp(db: Db, who: GoogleIdentity, now: Date): { token: string; expiresAt: Date } {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + GOOGLE_SIGN_UP_MINUTES * 60_000);
  db.transaction((tx) => {
    tx.delete(googleSignUps).where(lte(googleSignUps.expiresAt, now.toISOString())).run();
    tx.insert(googleSignUps).values({
      tokenHash: hashToken(token), sub: who.sub, email: who.email, name: who.name.slice(0, 40), expiresAt: expiresAt.toISOString(),
    }).run();
  }, { behavior: 'immediate' });
  return { token, expiresAt };
}

/** The unfinished Google sign-up this token belongs to, or null if unknown or expired. */
export function pendingGoogleSignUp(db: Db | Tx, token: string | undefined, now: Date): GoogleIdentity | null {
  if (!token) return null;
  const row = db.select().from(googleSignUps)
    .where(and(eq(googleSignUps.tokenHash, hashToken(token)), gt(googleSignUps.expiresAt, now.toISOString()))).get();
  return row ? { sub: row.sub, email: row.email, name: row.name } : null;
}

/** A username from the email's first part ("mali.s@lakeside.org" → mali.s), "-2", "-3"… when taken. */
export function freeUsername(tx: Db | Tx, email: string): string {
  let base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 28);
  if (base.length < 3) base = `${base}user`.slice(0, 28);
  const taken = (u: string) => !!tx.select({ id: users.id }).from(users).where(eq(users.username, u)).get();
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Finish a Google sign-up inside the caller's transaction: use up the pending row and make the
 * CUSTOMER account linked to that Google account. It has no usable password: it signs in with
 * Google only. The name is the one the person confirmed on the form.
 */
export function addGoogleCustomerAccount(
  tx: Tx, input: { token: string | undefined; name: unknown; customerId: number }, now: Date,
): Result<{ id: number; username: string }> {
  const who = pendingGoogleSignUp(tx, input.token, now);
  if (!who) return err('NOT_FOUND', 'Your Google sign-in has expired. Continue with Google again.');
  const name = displayNameSchema.safeParse(typeof input.name === 'string' ? input.name : '');
  if (!name.success) return err('INVALID_INPUT', name.error.issues[0].message, 'name');
  if (tx.select({ id: users.id }).from(users).where(eq(users.googleSub, who.sub)).get()) {
    return err('INVALID_INPUT', 'This Google account already has an account here. Sign in instead.');
  }
  const username = freeUsername(tx, who.email);
  const id = tx.insert(users).values({
    username, name: name.data, role: 'CUSTOMER', customerId: input.customerId, googleSub: who.sub,
    passwordHash: hashPassword(randomBytes(32).toString('base64url')), createdAt: now.toISOString(),
  }).returning({ id: users.id }).get().id;
  tx.delete(googleSignUps).where(eq(googleSignUps.tokenHash, hashToken(input.token!))).run();
  logSecurityEvent(tx, { type: 'SIGN_UP', actor: username, target: username, detail: `customer ${input.customerId} with Google` }, now);
  return ok({ id, username });
}

/**
 * A signed-in customer links their Google account, so either way signs in. Refused for staff and
 * when that Google account is already linked to someone else.
 */
export function linkGoogle(db: Db, input: { userId: number; sub: string }, now: Date): Result<void> {
  const u = db.select().from(users).where(eq(users.id, input.userId)).get();
  if (!u || !u.active) return err('NOT_FOUND', 'Your session has ended. Sign in again.');
  if (u.role !== 'CUSTOMER') return err('FORBIDDEN', 'Google sign-in is for customer accounts.');
  const other = db.select({ id: users.id }).from(users).where(eq(users.googleSub, input.sub)).get();
  if (other && other.id !== u.id) return err('INVALID_INPUT', 'That Google account is already linked to another account.');
  db.transaction((tx) => {
    tx.update(users).set({ googleSub: input.sub }).where(eq(users.id, u.id)).run();
    logSecurityEvent(tx, { type: 'GOOGLE_LINKED', actor: u.username, target: u.username }, now);
  }, { behavior: 'immediate' });
  return ok(undefined);
}

/** Whether this user can sign in with Google (shown in their menu). */
export function hasGoogle(db: Db, userId: number): boolean {
  return !!db.select({ s: users.googleSub }).from(users).where(eq(users.id, userId)).get()?.s;
}
