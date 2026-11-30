import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { sessions, users } from '@/shared/db/schema';
import {
  changeOwnPassword, hashPassword, listSecurityEvents, createUser, deleteUser, ensureDemoUsers, listUsers, setUserActive, signIn, signOut, updateUser, userForSession,
} from '@/modules/identity';
import type { Db } from '@/shared/db/client';

const now = new Date('2026-11-27T08:00:00.000Z');
const later = (h: number) => new Date(now.getTime() + h * 3_600_000);
let db: Db;
const idOf = (username: string) => db.select().from(users).where(eq(users.username, username)).get()!.id;
const login = (username: string, password = 'demo') => signIn(db, { username, password }, now);

beforeEach(() => {
  db = createTestDb();
  ensureDemoUsers(db, now);
});

describe('demo accounts', () => {
  it('creates the four roles once, and replaces them all on reset', () => {
    expect(listUsers(db).map((u) => [u.username, u.role])).toEqual([
      ['admin', 'ADMIN'], ['operator', 'OPERATOR'], ['planner', 'PLANNER'], ['qa', 'QA'],
    ]);
    createUser(db, { username: 'jane', name: 'Jane', role: 'QA', password: 'pass-word' }, now);
    ensureDemoUsers(db, now);
    expect(listUsers(db)).toHaveLength(5);
    expect(login('admin').ok).toBe(true);
    ensureDemoUsers(db, now, true);
    expect(listUsers(db)).toHaveLength(4);
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });
});

describe('signIn and sessions', () => {
  it('opens a 12-hour session that resolves to the user, case-insensitive username', () => {
    const r = signIn(db, { username: ' Admin ', password: 'demo' }, now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.expiresAt.toISOString()).toBe(later(12).toISOString());
    expect(userForSession(db, r.value.token, later(11))).toEqual({ id: idOf('admin'), username: 'admin', name: 'Ploy', role: 'ADMIN', customerId: null });
    expect(userForSession(db, r.value.token, later(12))).toBeNull();
  });

  it('stores only a hash of the token', () => {
    const r = login('qa');
    if (!r.ok) throw new Error();
    expect(db.select().from(sessions).all().map((s) => s.tokenHash)).not.toContain(r.value.token);
  });

  it('records the last sign-in', () => {
    login('qa');
    expect(listUsers(db).find((u) => u.username === 'qa')!.lastSignInAt).toBe(now.toISOString());
  });

  it('gives one message for an unknown user, a wrong password and a deactivated user', () => {
    setUserActive(db, { id: idOf('qa'), active: false });
    const msgs = [login('nobody'), login('admin', 'nope'), login('qa')].map((r) => !r.ok && r.error.message);
    expect(new Set(msgs)).toEqual(new Set(['Wrong username or password.']));
    expect(signIn(db, { username: '', password: 1 }, now)).toMatchObject({ ok: false });
  });

  it('ends the session on sign-out, and ignores unknown or missing tokens', () => {
    const r = login('admin');
    if (!r.ok) throw new Error();
    signOut(db, r.value.token, now);
    expect(userForSession(db, r.value.token, now)).toBeNull();
    expect(userForSession(db, 'made-up', now)).toBeNull();
    expect(userForSession(db, undefined, now)).toBeNull();
  });
});

describe('user commands', () => {
  it('creates a user who can sign in, and refuses a taken or bad username', () => {
    const r = createUser(db, { username: 'Jane.D', name: ' Jane ', role: 'OPERATOR', password: 'pass-word' }, now);
    expect(r.ok).toBe(true);
    expect(login('jane.d', 'pass-word').ok).toBe(true);
    expect(createUser(db, { username: 'admin', name: 'X', role: 'QA', password: 'pass-word' }, now))
      .toMatchObject({ ok: false, error: { field: 'username' } });
    expect(createUser(db, { username: 'a b', name: 'X', role: 'QA', password: 'pass-word' }, now))
      .toMatchObject({ ok: false, error: { field: 'username' } });
    expect(createUser(db, { username: 'abc', name: 'X', role: 'BOSS', password: 'pass-word' }, now))
      .toMatchObject({ ok: false, error: { field: 'role' } });
    expect(createUser(db, { username: 'abc', name: 'X', role: 'QA', password: '1234567' }, now))
      .toMatchObject({ ok: false, error: { field: 'password' } });
  });

  it('keeps the password when edit leaves it blank, and signs the user out on role or password change', () => {
    const id = idOf('operator');
    const s1 = login('operator');
    expect(updateUser(db, { id, name: 'Nok K', role: 'OPERATOR', password: '' }).ok).toBe(true);
    if (!s1.ok) throw new Error();
    expect(userForSession(db, s1.value.token, now)?.name).toBe('Nok K');
    expect(updateUser(db, { id, name: 'Nok K', role: 'QA' }).ok).toBe(true);
    expect(userForSession(db, s1.value.token, now)).toBeNull();
    const s2 = login('operator');
    updateUser(db, { id, name: 'Nok K', role: 'QA', password: 'new-pass-1' });
    if (!s2.ok) throw new Error();
    expect(userForSession(db, s2.value.token, now)).toBeNull();
    expect(login('operator').ok).toBe(false);
    expect(login('operator', 'new-pass-1').ok).toBe(true);
  });

  it('signs a deactivated user out at once and lets them back after reactivation', () => {
    const s = login('planner');
    setUserActive(db, { id: idOf('planner'), active: false });
    if (!s.ok) throw new Error();
    expect(userForSession(db, s.value.token, now)).toBeNull();
    setUserActive(db, { id: idOf('planner'), active: true });
    expect(login('planner').ok).toBe(true);
  });

  it('never leaves the system without an active admin', () => {
    const admin = idOf('admin');
    const msg = 'This is the only active admin. Make another user an admin first.';
    expect(updateUser(db, { id: admin, name: 'Ploy', role: 'QA' })).toMatchObject({ ok: false, error: { message: msg } });
    expect(setUserActive(db, { id: admin, active: false })).toMatchObject({ ok: false, error: { message: msg } });
    expect(deleteUser(db, admin)).toMatchObject({ ok: false, error: { message: msg } });
    updateUser(db, { id: idOf('qa'), name: 'Somchai', role: 'ADMIN' });
    expect(setUserActive(db, { id: admin, active: false }).ok).toBe(true);
  });

  it('deletes a user who never signed in, and asks to deactivate one who has', () => {
    expect(deleteUser(db, idOf('planner')).ok).toBe(true);
    login('qa');
    expect(deleteUser(db, idOf('qa'))).toMatchObject({ ok: false, error: { code: 'IN_USE' } });
    expect(deleteUser(db, 999)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('an admin acting on themselves', () => {
  it('cannot change their own role or deactivate themselves, but can rename themselves', () => {
    const admin = idOf('admin');
    updateUser(db, { id: idOf('qa'), name: 'Somchai', role: 'ADMIN' });
    const self = 'You cannot change your own role or deactivate yourself. Ask another admin.';
    expect(updateUser(db, { id: admin, name: 'Ploy', role: 'QA' }, { id: admin, username: 'admin' })).toMatchObject({ ok: false, error: { message: self } });
    expect(setUserActive(db, { id: admin, active: false }, { id: admin, username: 'admin' })).toMatchObject({ ok: false, error: { message: self } });
    expect(updateUser(db, { id: admin, name: 'Ploy S', role: 'ADMIN' }, { id: admin, username: 'admin' }).ok).toBe(true);
  });
});

describe('no lockout, a short cooldown (ADR-39, ADR-45)', () => {
  const at = (s: number) => new Date(now.getTime() + s * 1000);
  const tryAt = (s: number, password = 'wrong', device?: string) => signIn(db, { username: 'planner', password }, at(s), device);
  const tooMany = { ok: false, error: { message: expect.stringMatching(/^Too many failed sign-ins\. Wait \d seconds?/) } };

  it('after 5 failures, the next try waits 5 seconds after the last one; then the right password works', () => {
    for (let i = 0; i < 5; i++) expect(tryAt(i)).toMatchObject({ ok: false, error: { message: 'Wrong username or password.' } });
    // Even the right password is refused inside the cooldown, without checking it.
    expect(tryAt(6, 'demo')).toMatchObject({ ok: false, error: { message: 'Too many failed sign-ins. Wait 3 seconds and try again.' } });
    expect(listSecurityEvents(db)[0]).toMatchObject({ type: 'SIGN_IN_THROTTLED', actor: 'planner' });
    expect(tryAt(9, 'demo').ok).toBe(true);
  });

  it('caps guessing at one try per 5 seconds, however fast the requests come, and logs the flood once a minute', () => {
    let tried = 0;
    for (let s = 0; s < 60; s += 0.5) {
      const r = tryAt(s);
      if (!r.ok && r.error.message === 'Wrong username or password.') tried++;
    }
    expect(tried).toBeLessThanOrEqual(5 + 60 / 5);
    expect(listSecurityEvents(db).filter((e) => e.type === 'SIGN_IN_THROTTLED')).toHaveLength(1);
  });

  it('an attacker guessing every 5 seconds cannot keep the real user out of a browser they signed in from before', () => {
    const first = tryAt(0, 'demo');
    if (!first.ok) throw new Error();
    const device = first.value.device;
    // The attacker: one wrong guess every 5 seconds, from their own browser (no device cookie).
    for (let s = 1; s <= 116; s += 5) tryAt(s);
    // Two seconds after the latest guess, a new browser of the real user's is slowed like the attacker...
    expect(tryAt(118, 'demo')).toMatchObject(tooMany);
    // ...but their usual browser signs in at once, and keeps the same device token.
    const back = tryAt(118, 'demo', device);
    expect(back.ok && back.value.device).toBe(device);
  });

  it("a device token only helps the user it signed in as, and one that keeps failing loses its pass", () => {
    const admin = signIn(db, { username: 'admin', password: 'demo' }, at(0));
    if (!admin.ok) throw new Error();
    for (let i = 1; i <= 5; i++) tryAt(i);
    expect(tryAt(6, 'demo', admin.value.device)).toMatchObject(tooMany);

    const mine = tryAt(10, 'demo');
    if (!mine.ok) throw new Error();
    // Its first failure inside the 15 minutes (the 6th for this username) costs it the pass.
    tryAt(11, 'wrong', mine.value.device);
    expect(tryAt(12, 'demo', mine.value.device)).toMatchObject(tooMany);
  });

  it('is per username, also for names that do not exist (so it says nothing about which do)', () => {
    for (let i = 0; i < 5; i++) signIn(db, { username: 'nobody', password: 'x' }, at(i));
    expect(signIn(db, { username: 'nobody', password: 'x' }, at(5))).toMatchObject(tooMany);
    expect(signIn(db, { username: 'admin', password: 'demo' }, at(5)).ok).toBe(true);
  });

  it('forgets failures older than 15 minutes', () => {
    for (let i = 0; i < 5; i++) tryAt(i);
    expect(tryAt(15 * 60 + 5, 'demo').ok).toBe(true);
  });
});

describe('a customer account without its customer', () => {
  it('cannot sign in, and its open sessions stop working (no redirect loop between portal and app)', () => {
    const id = db.insert(users).values({ username: 'lost', name: 'Lost', role: 'CUSTOMER', customerId: 7, passwordHash: hashPassword('a-good-password'), createdAt: now.toISOString() })
      .returning({ id: users.id }).get().id;
    const s = signIn(db, { username: 'lost', password: 'a-good-password' }, now);
    if (!s.ok) throw new Error();
    db.update(users).set({ customerId: null }).where(eq(users.id, id)).run();
    expect(userForSession(db, s.value.token, now)).toBeNull();
    expect(signIn(db, { username: 'lost', password: 'a-good-password' }, now)).toMatchObject({ ok: false, error: { message: 'Wrong username or password.' } });
    expect(listSecurityEvents(db)[0]).toMatchObject({ type: 'SIGN_IN_FAILED', detail: 'customer account without a customer' });
  });
});

describe('session housekeeping', () => {
  it('drops expired sessions when someone signs in', () => {
    login('admin');
    signIn(db, { username: 'qa', password: 'demo' }, later(13));
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });
});

describe('security log', () => {
  const log = () => listSecurityEvents(db).map((e) => [e.type, e.actor, e.target, e.detail]).reverse();
  const by = (u: string) => ({ id: idOf(u), username: u });

  it('records sign-ins, failures with their reason and sign-out, never the password', () => {
    const r = login('admin');
    login('admin', 'hunter2-secret');
    login('nobody');
    setUserActive(db, { id: idOf('qa'), active: false }, by('admin'));
    login('qa');
    for (let i = 0; i < 5; i++) login('planner', 'x');
    if (r.ok) signOut(db, r.value.token, now);
    expect(log()).toEqual([
      ['SIGN_IN', 'admin', null, ''],
      ['SIGN_IN_FAILED', 'admin', null, 'wrong password'],
      ['SIGN_IN_FAILED', 'nobody', null, 'unknown username'],
      ['USER_DEACTIVATED', 'admin', 'qa', ''],
      ['SIGN_IN_FAILED', 'qa', null, 'deactivated user'],
      ...Array(4).fill(['SIGN_IN_FAILED', 'planner', null, 'wrong password']),
      ['SIGN_IN_FAILED', 'planner', null, 'wrong password'],
      ['SIGN_OUT', 'admin', null, ''],
    ]);
    // After the 5-second cooldown (ADR-45).
    signIn(db, { username: 'planner', password: 'demo' }, new Date(now.getTime() + 6000));
    expect(log().at(-1)).toEqual(['SIGN_IN', 'planner', null, '']);
    expect(JSON.stringify(listSecurityEvents(db))).not.toContain('hunter2');
  });

  it('records user changes with who made them and what changed', () => {
    const id = createUser(db, { username: 'jane', name: 'Jane', role: 'QA', password: 'pass-word' }, now, by('admin'));
    if (!id.ok) throw new Error();
    updateUser(db, { id: id.value.id, name: 'Jane D', role: 'PLANNER', password: 'new-pass-1' }, by('admin'));
    updateUser(db, { id: id.value.id, name: 'Jane D', role: 'PLANNER' }, by('admin'));
    setUserActive(db, { id: id.value.id, active: false }, by('admin'));
    setUserActive(db, { id: id.value.id, active: true }, by('admin'));
    deleteUser(db, id.value.id, by('admin'));
    expect(log()).toEqual([
      ['USER_CREATED', 'admin', 'jane', 'role QA'],
      ['USER_UPDATED', 'admin', 'jane', 'name, role QA → PLANNER, password'],
      ['USER_DEACTIVATED', 'admin', 'jane', ''],
      ['USER_REACTIVATED', 'admin', 'jane', ''],
      ['USER_DELETED', 'admin', 'jane', ''],
    ]);
  });

  it('logs nothing when a command is refused', () => {
    deleteUser(db, idOf('admin'), by('admin'));
    createUser(db, { username: 'admin', name: 'X', role: 'QA', password: 'pass-word' }, now, by('admin'));
    expect(log()).toEqual([]);
  });
});

describe('changing your own password', () => {
  it('needs the current password, keeps this session and ends the others', () => {
    const here = login('qa');
    const there = login('qa');
    if (!here.ok || !there.ok) throw new Error();
    const change = (current: unknown, next: unknown) =>
      changeOwnPassword(db, { userId: idOf('qa'), currentToken: here.value.token, current, next }, now);
    expect(change('wrong', 'long-enough')).toMatchObject({ ok: false, error: { field: 'current', message: 'Current password is wrong.' } });
    expect(change('demo', 'short')).toMatchObject({ ok: false, error: { field: 'next' } });
    expect(change('demo', 'demo')).toMatchObject({ ok: false, error: { field: 'next' } });
    expect(change('demo', 'long-enough').ok).toBe(true);
    expect(userForSession(db, here.value.token, now)?.username).toBe('qa');
    expect(userForSession(db, there.value.token, now)).toBeNull();
    expect(login('qa').ok).toBe(false);
    expect(login('qa', 'long-enough').ok).toBe(true);
    expect(listSecurityEvents(db).some((e) => e.type === 'PASSWORD_CHANGED' && e.actor === 'qa')).toBe(true);
  });

  it('a wrong current password is refused and logged, never cooled down; 5 wrong ones end that session', () => {
    const s = login('planner');
    if (!s.ok) throw new Error();
    const change = (current: string) =>
      changeOwnPassword(db, { userId: idOf('planner'), currentToken: s.value.token, current, next: 'long-enough' }, now);
    for (let i = 0; i < 4; i++) expect(change('x')).toMatchObject({ ok: false, error: { field: 'current', message: 'Current password is wrong.' } });
    // The real user, right after four mistakes: no wait.
    expect(userForSession(db, s.value.token, now)).not.toBeNull();
    expect(change('x')).toMatchObject({ ok: false, error: { message: 'Too many wrong passwords: you have been signed out. Sign in again.' } });
    expect(userForSession(db, s.value.token, now)).toBeNull();
  });

});
