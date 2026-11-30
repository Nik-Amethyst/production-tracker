import { desc } from 'drizzle-orm';
import { securityEvents } from './schema';
import type { Db, Tx } from '@/shared/db/client';

export const SECURITY_EVENT_LABEL = {
  SIGN_IN: 'Signed in',
  SIGN_IN_FAILED: 'Sign-in failed',
  /** An attempt refused during the few seconds' cooldown after repeated failures (ADR-45). */
  SIGN_IN_THROTTLED: 'Sign-in throttled',
  SIGN_OUT: 'Signed out',
  REFUSED: 'Refused',
  USER_CREATED: 'User created',
  SIGN_UP: 'Customer signed up',
  USER_UPDATED: 'User changed',
  USER_DEACTIVATED: 'User deactivated',
  USER_REACTIVATED: 'User reactivated',
  USER_DELETED: 'User deleted',
  PASSWORD_CHANGED: 'Password changed',
  GOOGLE_LINKED: 'Google account linked',
} as const;
export type SecurityEventType = keyof typeof SECURITY_EVENT_LABEL;

export type SecurityEvent = {
  id: number; at: string; type: SecurityEventType; actor: string | null; target: string | null; detail: string;
};

/** Who is acting, for user commands: the signed-in admin (or the user themselves). */
export type By = { id: number; username: string };

/**
 * Append one security event, inside the caller's transaction when given one, and print it as one
 * line for the server log (where an alerting tool would pick it up).
 */
export function logSecurityEvent(
  db: Db | Tx, e: { type: SecurityEventType; actor?: string | null; target?: string | null; detail?: string }, now: Date,
): void {
  const row = { at: now.toISOString(), type: e.type, actor: e.actor ?? null, target: e.target ?? null, detail: e.detail ?? '' };
  db.insert(securityEvents).values(row).run();
  const level = e.type === 'SIGN_IN_FAILED' || e.type === 'SIGN_IN_THROTTLED' || e.type === 'REFUSED' ? 'warn' : 'info';
  if (process.env.NODE_ENV !== 'test') console[level](`[security] ${JSON.stringify(row)}`);
}

export function listSecurityEvents(db: Db, limit = 50): SecurityEvent[] {
  return db.select().from(securityEvents).orderBy(desc(securityEvents.id)).limit(limit).all()
    .map((r) => ({ ...r, type: r.type as SecurityEventType }));
}
