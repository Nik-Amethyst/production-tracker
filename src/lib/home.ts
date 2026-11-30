import type { Role } from '@/modules/identity';

/** The simple user app (`/work`): the brief's four tasks, for people on the line. */
export const WORK_HOME = '/work';
/** The customer portal (ADR-38): a customer's own orders. */
export const PORTAL_HOME = '/portal';

/**
 * Where a role lands after sign-in when no `?next=` asks for a page: operators and QA run steps,
 * so they open the simple app; admins and planners manage the line from the full app; customers
 * see only their portal.
 */
export function homeFor(role: Role): string {
  if (role === 'CUSTOMER') return PORTAL_HOME;
  return role === 'OPERATOR' || role === 'QA' ? WORK_HOME : '/';
}
