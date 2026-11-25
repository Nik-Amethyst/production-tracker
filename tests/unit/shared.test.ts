import { describe, expect, it } from 'vitest';
import { normaliseActor } from '@/shared/actor';
import { formatQty, formatDate, formatDateTime } from '@/shared/format';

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
  it('formatDate', () => expect(formatDate('2026-11-23')).toBe('23 Nov 2026'));
  it('formatDateTime', () =>
    expect(formatDateTime('2026-11-23T14:05:00.000Z')).toBe('23 Nov 2026, 14:05'));
});
