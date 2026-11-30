import type { Role } from '@/modules/identity';

/** The simple user app (`/work`): the brief's four tasks, for people on the line. */
export const WORK_HOME = '/work';

/**
 * Where a role lands after sign-in when no `?next=` asks for a page: operators and QA run steps,
 * so they open the simple app; admins and planners manage the line from the full app.
 */
export function homeFor(role: Role): string {
  return role === 'OPERATOR' || role === 'QA' ? WORK_HOME : '/';
}
