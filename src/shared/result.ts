export type ViolationCode =
  | 'NOT_FOUND' | 'NOT_ACTIVE' | 'WRONG_STAGE' | 'AT_CAPACITY' | 'INSUFFICIENT_STOCK' | 'PARTS_NOT_READY'
  | 'IN_USE' | 'WRONG_STATUS' | 'NO_CONVERSION' | 'OVER_AVAILABLE' | 'NOT_INSPECTION' | 'INVALID_REWORK_TARGET' | 'STALE_VERSION' | 'INVALID_INPUT' | 'NOT_ORDERABLE' | 'MATERIAL_SHORT' | 'FORBIDDEN' | 'LABOUR_UNAVAILABLE' | 'MACHINE_UNAVAILABLE';
export type RuleViolation = { code: ViolationCode; message: string; field?: string };
export type Result<T> = { ok: true; value: T } | { ok: false; error: RuleViolation };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const err = (code: ViolationCode, message: string, field?: string): Result<never> => ({
  ok: false,
  error: field === undefined ? { code, message } : { code, message, field },
});

/** Thrown inside a transaction to roll it back; caught by runCommand. */
export class RuleError extends Error {
  violation: RuleViolation;
  constructor(violation: RuleViolation) {
    super(violation.message);
    this.name = 'RuleError';
    this.violation = violation;
  }
}
