import { afterEach, describe, expect, it } from 'vitest';
import { normaliseActor } from '@/shared/actor';
import { formatQty, formatDate, formatDateTime, formatDayMonth } from '@/shared/format';

describe('normaliseActor', () => {
  it('trims', () => expect(normaliseActor('  Ann ')).toBe('Ann'));
  it('empty -> null', () => expect(normaliseActor('')).toBeNull());
  it('whitespace -> null', () => expect(normaliseActor('   ')).toBeNull());
  it('caps at 40', () => expect(normaliseActor('x'.repeat(50))).toHaveLength(40));
  it('non-string -> null', () => expect(normaliseActor(42)).toBeNull());
});

describe('format', () => {
  it('formatQty', () => {
    expect(formatQty(2.4, 'kg')).toBe('2.4 kg');
    expect(formatQty(3, 'h')).toBe('3 h');
  });
  describe('timezones', () => {
    const orig = process.env.TZ;
    afterEach(() => {
      if (orig === undefined) delete process.env.TZ;
      else process.env.TZ = orig;
    });
    it('formatDateTime uses local tz', () => {
      process.env.TZ = 'Asia/Bangkok';
      expect(formatDateTime('2026-11-23T14:05:00Z')).toBe('23 Nov 2026, 21:05');
      expect(formatDateTime('2026-11-23T20:00:00Z')).toBe('24 Nov 2026, 03:00');
    });
    it.each(['America/Los_Angeles', 'Asia/Bangkok'])('formatDate never shifts (%s)', (tz) => {
      process.env.TZ = tz;
      expect(formatDate('2026-11-23')).toBe('23 Nov 2026');
    });
  });
});

describe('formatDayMonth', () => {
  it('drops the year and never shifts the day', () => {
    expect(formatDayMonth('2026-11-23')).toBe('23 Nov');
    expect(formatDayMonth('2026-01-05T00:00:00Z')).toBe('5 Jan');
  });
});
