import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { sessions, users } from '@/shared/db/schema';
import {
  resetThrottle, createUser, deleteUser, ensureDemoUsers, listUsers, setUserActive, signIn, signOut, updateUser, userForSession,
} from '@/modules/identity';
import type { Db } from '@/shared/db/client';

const now = new Date('2026-11-27T08:00:00.000Z');
const later = (h: number) => new Date(now.getTime() + h * 3_600_000);
let db: Db;
const idOf = (username: string) => db.select().from(users).where(eq(users.username, username)).get()!.id;
const login = (username: string, password = 'demo') => signIn(db, { username, password }, now);

beforeEach(() => {
  resetThrottle();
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
    expect(userForSession(db, r.value.token, later(11))).toEqual({ id: idOf('admin'), username: 'admin', name: 'Ploy', role: 'ADMIN' });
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
    signOut(db, r.value.token);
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
    expect(updateUser(db, { id: admin, name: 'Ploy', role: 'QA' }, admin)).toMatchObject({ ok: false, error: { message: self } });
    expect(setUserActive(db, { id: admin, active: false }, admin)).toMatchObject({ ok: false, error: { message: self } });
    expect(updateUser(db, { id: admin, name: 'Ploy S', role: 'ADMIN' }, admin).ok).toBe(true);
  });
});

describe('sign-in throttle', () => {
  it('refuses a username after five failures in 15 minutes, even with the right password', () => {
    for (let i = 0; i < 5; i++) expect(login('planner', 'wrong').ok).toBe(false);
    expect(login('planner')).toMatchObject({ ok: false, error: { message: 'Too many failed sign-ins. Try again in 15 minutes.' } });
    expect(signIn(db, { username: 'planner', password: 'demo' }, later(14.9 / 60))).toMatchObject({ ok: false });
    expect(signIn(db, { username: 'planner', password: 'demo' }, later(15.1 / 60)).ok).toBe(true);
  });

  it('counts unknown usernames too, and a success clears the count', () => {
    for (let i = 0; i < 5; i++) login('ghost', 'x');
    expect(login('ghost', 'x')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    for (let i = 0; i < 4; i++) login('qa', 'wrong');
    expect(login('qa').ok).toBe(true);
    expect(login('qa', 'wrong').ok).toBe(false);
    expect(login('qa').ok).toBe(true);
  });

  it('only counts failures for that username', () => {
    for (let i = 0; i < 5; i++) login('planner', 'wrong');
    expect(login('admin').ok).toBe(true);
  });
});

describe('session housekeeping', () => {
  it('drops expired sessions when someone signs in', () => {
    login('admin');
    signIn(db, { username: 'qa', password: 'demo' }, later(13));
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });
});
