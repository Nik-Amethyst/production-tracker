import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareForColumn, isAtRisk, isLate } from '@/modules/production/domain/status';

let origTz: string | undefined;
beforeEach(() => { origTz = process.env.TZ; process.env.TZ = 'Asia/Bangkok'; });
afterEach(() => { if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz; });

const now = () => new Date(2026, 10, 25, 15, 0);

describe('isLate', () => {
  it('is not late on the due day', () => {
    expect(isLate({ status: 'ACTIVE', dueDate: '2026-11-25' }, now())).toBe(false);
  });
  it('is late after the due day', () => {
    expect(isLate({ status: 'ACTIVE', dueDate: '2026-11-24' }, now())).toBe(true);
  });
  it('is never late when not ACTIVE', () => {
    expect(isLate({ status: 'COMPLETED', dueDate: '2026-11-01' }, now())).toBe(false);
    expect(isLate({ status: 'CANCELLED', dueDate: '2026-11-01' }, now())).toBe(false);
  });
});

describe('isAtRisk', () => {
  it('is at risk when due within 2 days and before the final two steps', () => {
    expect(isAtRisk({ status: 'ACTIVE', dueDate: '2026-11-27', stepSequence: 4 }, now(), 7)).toBe(true);
  });
  it('is not at risk at the final two steps', () => {
    expect(isAtRisk({ status: 'ACTIVE', dueDate: '2026-11-27', stepSequence: 6 }, now(), 7)).toBe(false);
  });
  it('is not at risk when due later than 2 days', () => {
    expect(isAtRisk({ status: 'ACTIVE', dueDate: '2026-11-30', stepSequence: 4 }, now(), 7)).toBe(false);
  });
  it('is not at risk when already late or not active', () => {
    expect(isAtRisk({ status: 'ACTIVE', dueDate: '2026-11-24', stepSequence: 1 }, now(), 7)).toBe(false);
    expect(isAtRisk({ status: 'COMPLETED', dueDate: '2026-11-26', stepSequence: null }, now(), 7)).toBe(false);
  });
});

describe('compareForColumn', () => {
  it('sorts URGENT first, then due date, then code', () => {
    const a = { priority: 'NORMAL', dueDate: '2026-11-26', code: 'ORD-0001' } as const;
    const b = { priority: 'URGENT', dueDate: '2026-11-30', code: 'ORD-0002' } as const;
    const c = { priority: 'NORMAL', dueDate: '2026-11-25', code: 'ORD-0003' } as const;
    const d = { priority: 'NORMAL', dueDate: '2026-11-25', code: 'ORD-0000' } as const;
    expect([a, b, c].sort(compareForColumn)).toEqual([b, c, a]);
    expect([c, d].sort(compareForColumn)).toEqual([d, c]);
  });
});
