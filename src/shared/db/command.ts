import { RuleError, type Result } from '../result';
import type { Db, Tx } from './client';

/**
 * Run fn in a synchronous transaction. An err result rolls back (via RuleError)
 * and is returned; any other thrown error propagates after rollback.
 *
 * BEGIN IMMEDIATE (ADR-33): the write lock is taken before the command reads, so the version and
 * capacity checks it makes are still true when it writes. A deferred transaction would read, then
 * fail with SQLITE_BUSY_SNAPSHOT if another connection wrote in between, which no wait can fix.
 * Inside an outer transaction (the seed) it nests as a savepoint.
 */
export function runCommand<T>(db: Db, fn: (tx: Tx) => Result<T>): Result<T> {
  try {
    return db.transaction((tx) => {
      const r = fn(tx);
      if (!r.ok) throw new RuleError(r.error);
      return r;
    }, { behavior: 'immediate' });
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.violation };
    throw e;
  }
}
