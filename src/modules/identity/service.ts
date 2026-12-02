import { createHash, randomBytes } from 'node:crypto';
import { and, count, eq, gt, lte, max, ne } from 'drizzle-orm';
import { z } from 'zod';
import { knownDevices, securityEvents, sessions, users } from './schema';
import { hashPassword, verifyPassword } from './password';
import { ROLES, type Role } from './permissions';
import { logSecurityEvent, type By } from './audit';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import { checkVersion, versionField } from '@/shared/versioned';

export const SESSION_HOURS = 12;

/** `customerId` is the customer a CUSTOMER account belongs to (ADR-38); null for staff. */
export type SessionUser = { id: number; username: string; name: string; role: Role; customerId: number | null };
export type UserView = SessionUser & { active: boolean; createdAt: string; lastSignInAt: string | null; version: number };

const WRONG = 'Wrong username or password.';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const usernameSchema = z.string().transform((s) => s.trim().toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9._-]{3,32}$/, 'Username must be 3–32 characters: a–z, 0–9, dot, dash or underscore'));
export const displayNameSchema = z.string().transform((s) => s.trim())
  .pipe(z.string().min(1, 'Name is required').max(40, 'Name must be 40 characters or fewer'));
/** New and changed passwords (OWASP A07). The seeded demo accounts keep the short `demo`. */
export const MIN_PASSWORD = 8;
const passwordSchema = z.string().min(MIN_PASSWORD, `Password must be at least ${MIN_PASSWORD} characters`)
  .max(200, 'Password must be 200 characters or fewer');
const roleSchema = z.enum(ROLES, 'Choose a role');

const createSchema = z.object({
  username: usernameSchema, name: displayNameSchema, role: roleSchema, password: passwordSchema,
});
/** An empty password on edit keeps the current one. */
const updateSchema = z.object({
  id: z.number().int(), name: displayNameSchema, role: roleSchema,
  password: z.union([z.literal(''), passwordSchema]).optional(),
  ...versionField,
});

function parse<T>(schema: z.ZodType<T>, input: unknown): Result<T> {
  const p = schema.safeParse(input);
  if (p.success) return ok(p.data);
  const issue = p.error.issues[0];
  return err('INVALID_INPUT', issue.message, issue.path.length ? String(issue.path[0]) : undefined);
}

function toView(u: typeof users.$inferSelect): UserView {
  return {
    id: u.id, username: u.username, name: u.name, role: u.role as Role, customerId: u.customerId, active: u.active,
    createdAt: u.createdAt, lastSignInAt: u.lastSignInAt, version: u.version,
  };
}

// ---------- sessions ----------

/**
 * Slow down, never lock out (ADR-45, replacing ADR-31's lockout that ADR-39 removed). After
 * `COOLDOWN_AFTER` failed sign-ins for a username within `COOLDOWN_WINDOW_MIN` minutes, the next
 * attempt must wait `COOLDOWN_SECONDS` after the latest failure. That caps password guessing at
 * about 720 tries an hour per username. A browser that has signed in as that user before (a known
 * device) skips the wait, so an attacker guessing every 5 seconds cannot keep the real user out
 * (OWASP's device cookies). Counted from the security log, so it holds across restarts.
 */
export const COOLDOWN_AFTER = 5;
export const COOLDOWN_SECONDS = 5;
const COOLDOWN_WINDOW_MIN = 15;
const tooFast = (s: number) => `Too many failed sign-ins. Wait ${s} second${s === 1 ? '' : 's'} and try again.`;

/** Seconds this username must still wait before another try (0: go ahead). */
export function signInCooldown(db: Db, actor: string, now: Date): number {
  const since = new Date(now.getTime() - COOLDOWN_WINDOW_MIN * 60_000).toISOString();
  const r = db.select({ n: count(), last: max(securityEvents.at) }).from(securityEvents)
    .where(and(eq(securityEvents.type, 'SIGN_IN_FAILED'), eq(securityEvents.actor, actor), gt(securityEvents.at, since))).get();
  if (!r || r.n < COOLDOWN_AFTER || !r.last) return 0;
  const left = new Date(r.last).getTime() + COOLDOWN_SECONDS * 1000 - now.getTime();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** Verified against when the username does not exist, so every attempt costs one scrypt. */
let dummyHash: string | undefined;

/**
 * Check the password and open a session. A missing user, a deactivated one and a wrong password
 * all get the same message and take the same work (one scrypt), so neither the answer nor its
 * timing reveals which usernames exist. No lockout (ADR-39), but a few seconds' wait after repeated
 * failures (ADR-45).
 */
export function signIn(
  db: Db, input: { username: unknown; password: unknown }, now: Date,
  /** The browser's device cookie, if it has one (ADR-45). */
  device?: string,
): Result<OpenedSession & { device: string }> {
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  if (!username || !password) return err('INVALID_INPUT', 'Enter your username and password.');
  // Usernames are logged as typed (capped): never the password.
  const typed = username.slice(0, 32);
  const known = knownDeviceOf(db, device, username);
  const wait = known ? 0 : signInCooldown(db, typed, now);
  if (wait > 0) {
    // One log line a minute per username is enough to see it; a flood must not grow the log.
    if (!recentlyThrottled(db, typed, now)) logSecurityEvent(db, { type: 'SIGN_IN_THROTTLED', actor: typed, detail: `wait ${wait}s` }, now);
    return err('INVALID_INPUT', tooFast(wait));
  }
  const u = db.select().from(users).where(eq(users.username, username)).get();
  const matches = verifyPassword(password, u?.passwordHash ?? (dummyHash ??= hashPassword(randomBytes(16).toString('hex'))));
  if (!u || !matches || !u.active || orphaned(u)) {
    // The reason is for the admin's log only; the form gives one message for all of them.
    const reason = !u ? 'unknown username' : !matches ? 'wrong password' : !u.active ? 'deactivated user' : 'customer account without a customer';
    logSecurityEvent(db, { type: 'SIGN_IN_FAILED', actor: typed, detail: known ? `${reason} (known device)` : reason }, now);
    // A known device that keeps failing loses its pass: a stolen device cookie is not unlimited guesses.
    if (known && failuresSince(db, typed, now) >= COOLDOWN_AFTER) db.delete(knownDevices).where(eq(knownDevices.tokenHash, known)).run();
    return err('INVALID_INPUT', WRONG);
  }
  // The password was checked before the write lock: if an admin changed it or deactivated the
  // user in between (another process), the old password must not open a session (ADR-33).
  const opened = openSession(db, u, now, (still) => still.passwordHash === u.passwordHash);
  if (!opened) {
    logSecurityEvent(db, { type: 'SIGN_IN_FAILED', actor: typed, detail: 'changed during sign-in' }, now);
    return err('INVALID_INPUT', WRONG);
  }
  return ok({ ...opened, device: rememberDevice(db, u.id, known ? device! : null, now) });
}

const DEVICE_DAYS = 365;

/** The stored hash of this browser's device token, if it signed in as `username` within a year. */
function knownDeviceOf(db: Db, device: string | undefined, username: string): string | null {
  if (!device) return null;
  const h = hashToken(device);
  const row = db.select({ username: users.username, lastUsedAt: knownDevices.lastUsedAt }).from(knownDevices)
    .innerJoin(users, eq(users.id, knownDevices.userId)).where(eq(knownDevices.tokenHash, h)).get();
  return row && row.username === username ? h : null;
}

/** Keep (or start) this browser's device token for the user; returns the token for the cookie. */
function rememberDevice(db: Db, userId: number, existing: string | null, now: Date): string {
  if (existing) {
    db.update(knownDevices).set({ lastUsedAt: now.toISOString() }).where(eq(knownDevices.tokenHash, hashToken(existing))).run();
    return existing;
  }
  const token = randomBytes(32).toString('base64url');
  db.transaction((tx) => {
    tx.delete(knownDevices).where(lte(knownDevices.lastUsedAt, new Date(now.getTime() - DEVICE_DAYS * 86_400_000).toISOString())).run();
    tx.insert(knownDevices).values({ tokenHash: hashToken(token), userId, createdAt: now.toISOString(), lastUsedAt: now.toISOString() }).run();
  }, { behavior: 'immediate' });
  return token;
}

function failuresSince(db: Db, actor: string, now: Date): number {
  const since = new Date(now.getTime() - COOLDOWN_WINDOW_MIN * 60_000).toISOString();
  return db.select({ n: count() }).from(securityEvents)
    .where(and(eq(securityEvents.type, 'SIGN_IN_FAILED'), eq(securityEvents.actor, actor), gt(securityEvents.at, since))).get()?.n ?? 0;
}

function recentlyThrottled(db: Db, actor: string, now: Date): boolean {
  const since = new Date(now.getTime() - 60_000).toISOString();
  return !!db.select({ id: securityEvents.id }).from(securityEvents)
    .where(and(eq(securityEvents.type, 'SIGN_IN_THROTTLED'), eq(securityEvents.actor, actor), gt(securityEvents.at, since))).get();
}

/** A customer account must belong to a customer; one that does not cannot use the portal or the staff app. */
const orphaned = (u: { role: string; customerId: number | null }) => u.role === 'CUSTOMER' && u.customerId === null;

export type OpenedSession = { token: string; expiresAt: Date; user: SessionUser };

/**
 * Open a session for a user whose credential was already checked, if they are still active and
 * `unchanged` still holds under the write lock. Shared by password and Google sign-in (ADR-44).
 */
export function openSession(
  db: Db, u: typeof users.$inferSelect, now: Date, unchanged: (still: typeof users.$inferSelect) => boolean, via?: string,
): OpenedSession | null {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
  const opened = db.transaction((tx) => {
    const still = tx.select().from(users).where(eq(users.id, u.id)).get();
    if (!still || !still.active || !unchanged(still)) return false;
    // Housekeeping: expired sessions are useless; drop them rather than keep them forever.
    tx.delete(sessions).where(lte(sessions.expiresAt, now.toISOString())).run();
    tx.insert(sessions).values({
      tokenHash: hashToken(token), userId: u.id, createdAt: now.toISOString(), expiresAt: expiresAt.toISOString(),
    }).run();
    tx.update(users).set({ lastSignInAt: now.toISOString() }).where(eq(users.id, u.id)).run();
    logSecurityEvent(tx, { type: 'SIGN_IN', actor: u.username, ...(via ? { detail: via } : {}) }, now);
    return true;
  }, { behavior: 'immediate' });
  if (!opened) return null;
  const { id, name, role, customerId } = toView(u);
  return { token, expiresAt, user: { id, username: u.username, name, role, customerId } };
}

/**
 * Sign a staff member into another database (ADR-53: switching to a workspace or back to the demo
 * copy): the account with the same username there, else that database's admin.
 */
export function openSessionAs(db: Db, username: string, now: Date): OpenedSession | null {
  const staff = (name: string) => db.select().from(users)
    .where(and(eq(users.username, name), eq(users.active, true), ne(users.role, 'CUSTOMER'))).get();
  const u = staff(username) ?? staff('admin');
  return u ? openSession(db, u, now, () => true, 'switched database') : null;
}

export function signOut(db: Db, token: string, now: Date): void {
  const row = db.select({ username: users.username }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token))).get();
  db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
  if (row) logSecurityEvent(db, { type: 'SIGN_OUT', actor: row.username }, now);
}

/** The active user a session token belongs to, or null if it is unknown, expired or deactivated. */
export function userForSession(db: Db, token: string | undefined, now: Date): SessionUser | null {
  if (!token) return null;
  const row = db.select({ s: sessions, u: users }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token))).get();
  if (!row || !row.u.active || orphaned(row.u) || row.s.expiresAt <= now.toISOString()) return null;
  return { id: row.u.id, username: row.u.username, name: row.u.name, role: row.u.role as Role, customerId: row.u.customerId };
}

const endSessions = (tx: Tx, userId: number) => tx.delete(sessions).where(eq(sessions.userId, userId)).run();

// ---------- users ----------

export function listUsers(db: Db): UserView[] {
  return db.select().from(users).all().map(toView)
    .sort((a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username));
}

/** Is this user the only active admin? Then they must stay an active admin. */
function isLastAdmin(tx: Tx, u: typeof users.$inferSelect): boolean {
  if (u.role !== 'ADMIN' || !u.active) return false;
  return !tx.select({ id: users.id }).from(users)
    .where(and(eq(users.role, 'ADMIN'), eq(users.active, true), ne(users.id, u.id))).get();
}

const LAST_ADMIN = 'This is the only active admin. Make another user an admin first.';

export function createUser(db: Db, input: unknown, now: Date, by?: By): Result<{ id: number }> {
  const p = parse(createSchema, input);
  if (!p.ok) return p;
  const v = p.value;
  return runCommand(db, (tx) => {
    if (tx.select().from(users).where(eq(users.username, v.username)).get()) {
      return err('INVALID_INPUT', `Username ${v.username} is taken`, 'username');
    }
    const id = tx.insert(users).values({
      username: v.username, name: v.name, role: v.role, passwordHash: hashPassword(v.password),
      createdAt: now.toISOString(),
    }).returning({ id: users.id }).get().id;
    logSecurityEvent(tx, { type: 'USER_CREATED', actor: by?.username, target: v.username, detail: `role ${v.role}` }, now);
    return ok({ id });
  });
}

const SELF = 'You cannot change your own role or deactivate yourself. Ask another admin.';

/**
 * Change name, role, and password if one is given. A role or password change signs them out.
 * `by` is the admin making the change: they cannot change their own role.
 */
export function updateUser(db: Db, input: unknown, by?: By, now = new Date()): Result<void> {
  const p = parse(updateSchema, input);
  if (!p.ok) return p;
  const v = p.value;
  return runCommand(db, (tx) => {
    const u = tx.select().from(users).where(eq(users.id, v.id)).get();
    if (!u) return err('NOT_FOUND', 'User not found');
    if (u.role === 'CUSTOMER') return err('INVALID_INPUT', `${u.username} is a customer account — deactivate it instead.`);
    const fresh = checkVersion(u.username, u.version, v.version);
    if (!fresh.ok) return fresh;
    if (by?.id === u.id && v.role !== u.role) return err('INVALID_INPUT', SELF, 'role');
    if (v.role !== 'ADMIN' && isLastAdmin(tx, u)) return err('INVALID_INPUT', LAST_ADMIN, 'role');
    const newPassword = v.password ? hashPassword(v.password) : null;
    tx.update(users).set({ name: v.name, role: v.role, version: u.version + 1, ...(newPassword ? { passwordHash: newPassword } : {}) })
      .where(eq(users.id, v.id)).run();
    if (newPassword || v.role !== u.role) endSessions(tx, v.id);
    const changes = [
      v.name !== u.name && 'name', v.role !== u.role && `role ${u.role} → ${v.role}`, newPassword && 'password',
    ].filter(Boolean).join(', ');
    if (changes) logSecurityEvent(tx, { type: 'USER_UPDATED', actor: by?.username, target: u.username, detail: changes }, now);
    return ok(undefined);
  });
}

// ---------- customer accounts (ADR-38) ----------

const accountSchema = z.object({ username: usernameSchema, name: displayNameSchema, password: passwordSchema });

/**
 * A customer's own account, made by sign-up inside the caller's transaction (with the customer
 * record it belongs to). The role is always CUSTOMER: sign-up can never make staff.
 */
export function addCustomerAccount(
  tx: Tx, input: { username: unknown; name: unknown; password: unknown; customerId: number }, now: Date,
): Result<{ id: number }> {
  const p = parse(accountSchema, input);
  if (!p.ok) return p;
  const v = p.value;
  if (tx.select({ id: users.id }).from(users).where(eq(users.username, v.username)).get()) {
    return err('INVALID_INPUT', `Username ${v.username} is taken`, 'username');
  }
  const id = tx.insert(users).values({
    username: v.username, name: v.name, role: 'CUSTOMER', customerId: input.customerId,
    passwordHash: hashPassword(v.password), createdAt: now.toISOString(),
  }).returning({ id: users.id }).get().id;
  logSecurityEvent(tx, { type: 'SIGN_UP', actor: v.username, target: v.username, detail: `customer ${input.customerId}` }, now);
  return ok({ id });
}

/** Whether any account belongs to this customer (ADR-38), so the customer cannot be deleted under it. */
export function hasCustomerAccounts(db: Pick<Db, 'select'>, customerId: number): boolean {
  return !!db.select({ id: users.id }).from(users).where(eq(users.customerId, customerId)).get();
}

/** Deactivating signs the user out at once; their history keeps their name. */
export function setUserActive(db: Db, input: { id: number; active: boolean }, by?: By, now = new Date()): Result<void> {
  return runCommand(db, (tx) => {
    const u = tx.select().from(users).where(eq(users.id, input.id)).get();
    if (!u) return err('NOT_FOUND', 'User not found');
    if (by?.id === u.id && !input.active) return err('INVALID_INPUT', SELF);
    if (!input.active && isLastAdmin(tx, u)) return err('INVALID_INPUT', LAST_ADMIN);
    tx.update(users).set({ active: input.active }).where(eq(users.id, input.id)).run();
    if (!input.active) endSessions(tx, input.id);
    if (input.active !== u.active) {
      logSecurityEvent(tx, { type: input.active ? 'USER_REACTIVATED' : 'USER_DEACTIVATED', actor: by?.username, target: u.username }, now);
    }
    return ok(undefined);
  });
}

/** Only a user who has never signed in can be deleted; anyone else may have history, so archive. */
export function deleteUser(db: Db, id: number, by?: By, now = new Date()): Result<void> {
  return runCommand(db, (tx) => {
    const u = tx.select().from(users).where(eq(users.id, id)).get();
    if (!u) return err('NOT_FOUND', 'User not found');
    if (isLastAdmin(tx, u)) return err('INVALID_INPUT', LAST_ADMIN);
    if (u.lastSignInAt) return err('IN_USE', `${u.username} has signed in before — deactivate them instead.`);
    tx.delete(users).where(eq(users.id, id)).run();
    logSecurityEvent(tx, { type: 'USER_DELETED', actor: by?.username, target: u.username }, now);
    return ok(undefined);
  });
}

const WRONG_CURRENT = 'wrong current password on password change';

function wrongCurrentSince(db: Db, actor: string, now: Date): number {
  const since = new Date(now.getTime() - COOLDOWN_WINDOW_MIN * 60_000).toISOString();
  return db.select({ n: count() }).from(securityEvents).where(and(
    eq(securityEvents.type, 'SIGN_IN_FAILED'), eq(securityEvents.actor, actor), eq(securityEvents.detail, WRONG_CURRENT), gt(securityEvents.at, since),
  )).get()?.n ?? 0;
}

/**
 * A user changes their own password (OWASP A07): the current one must match, the new one meets the
 * length rule, and every other session of theirs ends; the one they are using stays. A wrong
 * current password is logged like a failed sign-in.
 */
export function changeOwnPassword(
  db: Db, input: { userId: number; currentToken: string; current: unknown; next: unknown }, now: Date,
): Result<void> {
  const u = db.select().from(users).where(eq(users.id, input.userId)).get();
  if (!u || !u.active) return err('NOT_FOUND', 'User not found');
  if (typeof input.current !== 'string' || !verifyPassword(input.current, u.passwordHash)) {
    logSecurityEvent(db, { type: 'SIGN_IN_FAILED', actor: u.username, detail: WRONG_CURRENT }, now);
    // No cooldown here (ADR-45): the real user is signed in and must be able to change it. But a
    // stolen session must not become a password-guessing machine: after 5 wrong tries, it ends.
    if (wrongCurrentSince(db, u.username, now) >= COOLDOWN_AFTER) {
      db.delete(sessions).where(eq(sessions.tokenHash, hashToken(input.currentToken))).run();
      return err('INVALID_INPUT', 'Too many wrong passwords: you have been signed out. Sign in again.', 'current');
    }
    return err('INVALID_INPUT', 'Current password is wrong.', 'current');
  }
  const p = parse(passwordSchema, input.next);
  if (!p.ok) return err('INVALID_INPUT', p.error.message, 'next');
  if (p.value === input.current) return err('INVALID_INPUT', 'Choose a password different from the current one.', 'next');
  return runCommand(db, (tx) => {
    tx.update(users).set({ passwordHash: hashPassword(p.value) }).where(eq(users.id, u.id)).run();
    tx.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.tokenHash, hashToken(input.currentToken)))).run();
    logSecurityEvent(tx, { type: 'PASSWORD_CHANGED', actor: u.username, target: u.username }, now);
    return ok(undefined);
  });
}

// ---------- demo accounts ----------

export const DEMO_PASSWORD = 'demo';
/** Same names as the seeded history, so past events point at people who can sign in. */
export const DEMO_USERS: readonly { username: string; name: string; role: Role }[] = [
  { username: 'admin', name: 'Ploy', role: 'ADMIN' },
  { username: 'planner', name: 'Arthit', role: 'PLANNER' },
  { username: 'operator', name: 'Nok', role: 'OPERATOR' },
  { username: 'qa', name: 'Somchai', role: 'QA' },
];

/** The demo customer account (ADR-38): a contact at one seeded customer. */
export const DEMO_CUSTOMER = { username: 'customer', name: 'Dr. Mali', role: 'CUSTOMER' as const };

/**
 * Reset demo data replaces every customer, so the accounts linked to them go too: delete the
 * customer accounts and put the demo one back, linked to `customerId`.
 */
export function resetCustomerAccounts(db: Db, customerId: number, now: Date): void {
  db.transaction((tx) => {
    tx.delete(users).where(eq(users.role, 'CUSTOMER')).run();
    tx.insert(users).values({ ...DEMO_CUSTOMER, customerId, passwordHash: hashPassword(DEMO_PASSWORD), createdAt: now.toISOString() }).run();
  }, { behavior: 'immediate' });
}

/** Add the demo customer account if it is missing (a database seeded before ADR-38). */
export function ensureDemoCustomer(db: Db, customerId: number, now: Date): void {
  if (db.select({ id: users.id }).from(users).where(eq(users.username, DEMO_CUSTOMER.username)).get()) return;
  db.insert(users).values({ ...DEMO_CUSTOMER, customerId, passwordHash: hashPassword(DEMO_PASSWORD), createdAt: now.toISOString() }).run();
}

/**
 * Create the demo accounts when there are no staff users; with `reset`, replace every user first.
 * Customer accounts do not count: the seed adds the demo customer before this runs (ADR-38).
 */
export function ensureDemoUsers(db: Db, now: Date, reset = false): void {
  db.transaction((tx) => {
    if (reset) {
      tx.delete(securityEvents).run();
      tx.delete(sessions).run();
      tx.delete(users).run();
    } else if (tx.select({ id: users.id }).from(users).where(ne(users.role, 'CUSTOMER')).limit(1).get()) {
      return;
    }
    for (const u of DEMO_USERS) {
      tx.insert(users).values({ ...u, passwordHash: hashPassword(DEMO_PASSWORD), createdAt: now.toISOString() }).run();
    }
  }, { behavior: 'immediate' });
}
