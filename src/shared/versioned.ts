import { z } from 'zod';
import { err, ok, type Result } from './result';

/**
 * Optimistic locking for master-data edits (ADR-33). An edit form carries the version of the
 * record it was opened on; if someone saved the record since, the edit is refused instead of
 * silently overwriting their change. Each successful edit bumps the version.
 *
 * `version` is optional in the module commands so internal callers that act on the current row
 * (station reorder, the seed) need not read it first; every server action that edits what a user
 * saw passes it.
 */
export const versionField = { version: z.number().int().min(0).optional() };

export const changedSince = (name: string) =>
  `${name} was changed by someone else since you opened it — refreshed. Open it again to see the latest.`;

export function checkVersion(name: string, current: number, seen: number | undefined): Result<void> {
  return seen === undefined || seen === current ? ok(undefined) : err('STALE_VERSION', changedSince(name));
}
