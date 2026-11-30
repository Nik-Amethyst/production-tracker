import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { customers, securityEvents, users } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import {
  GOOGLE_SIGN_UP_MINUTES, linkGoogle, pendingGoogleSignUp, signInWithGoogle, startGoogleSignUp, userForSession,
} from '@/modules/identity';
import { signUpCustomer, signUpCustomerWithGoogle } from '@/lib/customer-signup';

/** Sign in with Google for customers (ADR-44): which account a Google account is. */
const now = new Date('2026-11-30T05:00:00.000Z');
const who = { sub: 'g-1', email: 'mali@lakeside.example', name: 'Dr. Mali' };
let db: Db;
beforeEach(() => { db = createTestDb(); });

const signUp = (token: string | undefined, extra: Record<string, string> = {}) =>
  signUpCustomerWithGoogle(db, { token, organisation: 'Lakeside Medical Centre', name: 'Dr. Mali', phone: '', ...extra }, now);

describe('a Google account nobody uses yet', () => {
  it('is not signed in: it starts a sign-up that remembers who Google said it is, for a while', () => {
    const r = signInWithGoogle(db, 'g-1', now);
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
    const { token } = startGoogleSignUp(db, who, now);
    expect(pendingGoogleSignUp(db, token, now)).toEqual(who);
    expect(pendingGoogleSignUp(db, token, new Date(now.getTime() + GOOGLE_SIGN_UP_MINUTES * 60_000))).toBeNull();
    expect(pendingGoogleSignUp(db, 'guess', now)).toBeNull();
  });

  it('finishing sign-up makes the customer with the Google email and an account that signs in with Google', () => {
    const { token } = startGoogleSignUp(db, who, now);
    const r = signUp(token);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.username).toBe('mali');
    expect(db.select().from(customers).where(eq(customers.id, r.value.customerId)).get())
      .toMatchObject({ name: 'Lakeside Medical Centre', email: 'mali@lakeside.example', contactName: 'Dr. Mali' });
    expect(db.select().from(users).where(eq(users.id, r.value.userId)).get()).toMatchObject({ role: 'CUSTOMER', googleSub: 'g-1' });
    const s = signInWithGoogle(db, 'g-1', now);
    if (!s.ok) throw new Error(s.error.message);
    expect(userForSession(db, s.value.token, now)).toMatchObject({ username: 'mali', role: 'CUSTOMER', customerId: r.value.customerId });
    // The pending sign-up is used up: it cannot make a second account.
    expect(pendingGoogleSignUp(db, token, now)).toBeNull();
    expect(signUp(token).ok).toBe(false);
  });

  it('needs the hospital, and leaves nothing behind when refused', () => {
    const { token } = startGoogleSignUp(db, who, now);
    const r = signUp(token, { organisation: ' ' });
    expect(!r.ok && r.error.field).toBe('organisation');
    expect(db.select().from(customers).all()).toHaveLength(0);
    expect(pendingGoogleSignUp(db, token, now)).toEqual(who);
  });

  it('without the sign-up cookie (or after it expired) nothing is made', () => {
    const r = signUp(undefined);
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
    expect(db.select().from(users).all()).toHaveLength(0);
  });

  it('takes a free username when the email name is taken', () => {
    signUpCustomer(db, { organisation: 'Other', name: 'Mali', username: 'mali', email: 'x@y.z', phone: '', password: 'password1' }, now);
    const r = signUp(startGoogleSignUp(db, who, now).token);
    expect(r.ok && r.value.username).toBe('mali-2');
  });
});

describe('a linked Google account', () => {
  it('a deactivated account does not sign in, and the attempt is logged', () => {
    const r = signUp(startGoogleSignUp(db, who, now).token);
    if (!r.ok) throw new Error();
    db.update(users).set({ active: false }).where(eq(users.id, r.value.userId)).run();
    const s = signInWithGoogle(db, 'g-1', now);
    expect(!s.ok && s.error.code).toBe('NOT_ACTIVE');
    expect(db.select().from(securityEvents).all().at(-1)).toMatchObject({ type: 'SIGN_IN_FAILED', detail: 'Google: deactivated user' });
  });

  it('a customer with a password can link Google, then sign in either way; a Google account links to one account only', () => {
    const a = signUpCustomer(db, { organisation: 'Lakeside', name: 'Dr. Mali', username: 'drmali', email: 'm@l.example', phone: '', password: 'password1' }, now);
    const b = signUpCustomer(db, { organisation: 'Northgate', name: 'Dr. Lee', username: 'drlee', email: 'l@n.example', phone: '', password: 'password1' }, now);
    if (!a.ok || !b.ok) throw new Error();
    expect(linkGoogle(db, { userId: a.value.userId, sub: 'g-9' }, now).ok).toBe(true);
    const s = signInWithGoogle(db, 'g-9', now);
    expect(s.ok && s.value.user.username).toBe('drmali');
    const taken = linkGoogle(db, { userId: b.value.userId, sub: 'g-9' }, now);
    expect(!taken.ok && taken.error.message).toMatch(/already linked/);
  });

  it('staff cannot link Google', () => {
    const id = db.insert(users).values({ username: 'ploy', name: 'Ploy', role: 'ADMIN', passwordHash: 'x', createdAt: now.toISOString() })
      .returning({ id: users.id }).get().id;
    const r = linkGoogle(db, { userId: id, sub: 'g-5' }, now);
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
  });
});
