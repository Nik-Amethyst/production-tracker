import { describe, expect, it } from 'vitest';
import { healthRank, itemHealth, orderHealth } from '@/lib/order-health';

const a = (late = false, atRisk = false) => ({ status: 'ACTIVE' as const, late, atRisk });
const done = { status: 'COMPLETED' as const, late: false, atRisk: false };
const cancelled = { status: 'CANCELLED' as const, late: false, atRisk: false };

describe('itemHealth', () => {
  it('names an active item by its date', () => {
    expect(itemHealth(a())).toBe('ON_TRACK');
    expect(itemHealth(a(false, true))).toBe('AT_RISK');
    expect(itemHealth(a(true))).toBe('LATE');
  });
  it('ignores the flags once finished or cancelled', () => {
    expect(itemHealth({ ...done, late: true })).toBe('FINISHED');
    expect(itemHealth({ ...cancelled, atRisk: true })).toBe('CANCELLED');
  });
});

describe('orderHealth', () => {
  it('is the worst unfinished item', () => {
    expect(orderHealth([a(), a(false, true), done])).toBe('AT_RISK');
    expect(orderHealth([a(false, true), a(true)])).toBe('LATE');
    expect(orderHealth([done, a()])).toBe('ON_TRACK');
  });
  it('is finished when nothing is left to make, cancelled only when every item was', () => {
    expect(orderHealth([done, cancelled])).toBe('FINISHED');
    expect(orderHealth([cancelled, cancelled])).toBe('CANCELLED');
    expect(orderHealth([])).toBe('CANCELLED');
  });
  it('puts the customer approval first (ADR-43)', () => {
    expect(itemHealth({ ...a(true), stage: 'APPROVAL' })).toBe('APPROVAL');
    expect(orderHealth([a(true), { ...a(), stage: 'APPROVAL' }])).toBe('APPROVAL');
    expect(itemHealth({ ...done, stage: 'APPROVAL' })).toBe('FINISHED');
  });
  it('ranks late first', () => {
    expect(['ON_TRACK', 'LATE', 'FINISHED', 'AT_RISK'].sort((x, y) => healthRank(x as never) - healthRank(y as never)))
      .toEqual(['LATE', 'AT_RISK', 'ON_TRACK', 'FINISHED']);
  });
});

describe('caseLabel', () => {
  it('prefixes Case unless the reference already starts with it', async () => {
    const { caseLabel } = await import('@/lib/portal-orders');
    expect(caseLabel('LSMC-77')).toBe('Case LSMC-77');
    expect(caseLabel(' CASE-2611-08 ')).toBe('CASE-2611-08');
    expect(caseLabel('Case 12')).toBe('Case 12');
    expect(caseLabel('Casement-1')).toBe('Case Casement-1');
  });
});
