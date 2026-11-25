import { RuleError, type Result } from '../result';
import type { Db, Tx } from './client';

/**
 * Run fn in a synchronous transaction. An err result rolls back (via RuleError)
 * and is returned; any other thrown error propagates after rollback.
 */
export function runCommand<T>(db: Db, fn: (tx: Tx) => Result<T>): Result<T> {
  try {
    return db.transaction((tx) => {
      const r = fn(tx);
      if (!r.ok) throw new RuleError(r.error);
      return r;
    });
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.violation };
    throw e;
  }
}
