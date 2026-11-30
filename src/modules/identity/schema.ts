import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  passwordHash: text('password_hash').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  lastSignInAt: text('last_sign_in_at'),
  /** The customer a CUSTOMER account belongs to (ADR-38); null for staff. No FK: customers module. */
  customerId: integer('customer_id'),
  /** Optimistic lock for an admin's edits (ADR-33). Sign-in does not bump it. */
  version: integer('version').notNull().default(0),
  /** The Google account (OpenID `sub`) that may sign in as this customer (ADR-44); null if none. */
  googleSub: text('google_sub').unique(),
});

/** One row per signed-in browser. The cookie holds the token; only its SHA-256 is stored. */
export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
});

/**
 * A browser that has signed in as this user before (ADR-45, OWASP "device cookies"): it skips the
 * cooldown after repeated failures, so someone guessing a password cannot keep the real user out.
 * The browser holds a long-lived random token; only its SHA-256 is here.
 */
export const knownDevices = sqliteTable('known_devices', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at').notNull(),
});

/**
 * A Google sign-in with no account yet (ADR-44): who Google says they are, kept for 15 minutes
 * while they name their hospital. The browser holds the token in a cookie; only its SHA-256 is here.
 */
export const googleSignUps = sqliteTable('google_sign_ups', {
  tokenHash: text('token_hash').primaryKey(),
  sub: text('sub').notNull(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  expiresAt: text('expires_at').notNull(),
});

/**
 * Security log (OWASP A09, ADR-31): sign-ins, failures, refusals and user changes. Append-only.
 * Names are stored as text, like the order event log, so the record outlives the user row.
 */
export const securityEvents = sqliteTable('security_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: text('at').notNull(),
  type: text('type').notNull(),
  /** Who did it: the signed-in username, or the username typed at sign-in. */
  actor: text('actor'),
  /** The user it was done to, for user changes. */
  target: text('target'),
  detail: text('detail').notNull().default(''),
}, (t) => [
  // The sign-in cooldown counts a username's recent failures on every attempt (ADR-45).
  index('security_events_type_actor_at_idx').on(t.type, t.actor, t.at),
]);
