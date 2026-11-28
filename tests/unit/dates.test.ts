import { describe, expect, it } from 'vitest';
import { addPeriod, isExpired, isYmd, localYmd, periodText } from '@/shared/dates';

describe('addPeriod (shelf life, ADR-35)', () => {
  it('the user example: finished 29 Nov 2026 + 6 months expires 29 May 2027', () => {
    expect(addPeriod('2026-11-29', 6, 'MONTH')).toBe('2027-05-29');
  });
  it('clamps to the last day of a shorter month, leap years included', () => {
    expect(addPeriod('2026-08-31', 6, 'MONTH')).toBe('2027-02-28');
    expect(addPeriod('2027-08-31', 6, 'MONTH')).toBe('2028-02-29');
    expect(addPeriod('2028-02-29', 1, 'YEAR')).toBe('2029-02-28');
  });
  it('days and years', () => {
    expect(addPeriod('2026-12-20', 30, 'DAY')).toBe('2027-01-19');
    expect(addPeriod('2026-11-29', 5, 'YEAR')).toBe('2031-11-29');
    expect(addPeriod('2026-01-31', 13, 'MONTH')).toBe('2027-02-28');
  });
});

describe('isExpired', () => {
  it('a lot is usable through the end of its expiry date (local time)', () => {
    expect(isExpired('2026-11-29', new Date(2026, 10, 29, 23, 59))).toBe(false);
    expect(isExpired('2026-11-29', new Date(2026, 10, 30, 0, 0))).toBe(true);
    expect(isExpired(null, new Date(2030, 0, 1))).toBe(false);
  });
});

describe('helpers', () => {
  it('isYmd, localYmd and periodText', () => {
    expect(isYmd('2027-02-29')).toBe(false);
    expect(isYmd('2028-02-29')).toBe(true);
    expect(localYmd(new Date(2026, 0, 5, 1))).toBe('2026-01-05');
    expect([periodText(1, 'YEAR'), periodText(6, 'MONTH'), periodText(90, 'DAY')]).toEqual(['1 year', '6 months', '90 days']);
  });
});
