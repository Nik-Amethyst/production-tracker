import { describe, expect, it } from 'vitest';
import { consumptionSeries, lastDays } from '@/lib/consumption-series';

describe('lastDays', () => {
  it('lists n local days ending today, oldest first', () => {
    const d = lastDays(new Date(2026, 10, 25, 15, 30), 3);
    expect(d).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
  });

  it('crosses a month and year boundary', () => {
    const d = lastDays(new Date(2027, 0, 2, 0, 5), 14);
    expect(d).toHaveLength(14);
    expect(d[0]).toBe('2026-12-20');
    expect(d.slice(-4)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('handles 30-day months and leap February', () => {
    expect(lastDays(new Date(2028, 2, 2, 12), 4)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02']);
  });
});

describe('consumptionSeries', () => {
  const now = new Date(2026, 10, 2, 9, 0); // 2 Nov 2026
  const rows = [
    { day: '2026-10-31', resourceId: 1, quantity: 2.5 },
    { day: '2026-11-02', resourceId: 1, quantity: 1 },
    { day: '2026-11-01', resourceId: 2, quantity: 9 },
    { day: '2026-10-01', resourceId: 1, quantity: 7 }, // outside the window
  ];

  it('fills missing days with 0 across a month boundary and ignores other resources', () => {
    const s = consumptionSeries(rows, 1, now, 4);
    expect(s.points.map((p) => [p.day, p.quantity])).toEqual([
      ['2026-10-30', 0], ['2026-10-31', 2.5], ['2026-11-01', 0], ['2026-11-02', 1],
    ]);
    expect(s.points.map((p) => p.label)).toEqual(['30 Oct', '31 Oct', '1 Nov', '2 Nov']);
    expect(s.total).toBe(3.5);
  });

  it('is all zeros with total 0 when the resource has no rows', () => {
    const s = consumptionSeries(rows, 99, now, 14);
    expect(s.points).toHaveLength(14);
    expect(s.total).toBe(0);
  });

  it('sums without float drift', () => {
    const r = [0.1, 0.2].map((quantity, i) => ({ day: `2026-11-0${i + 1}`, resourceId: 1, quantity }));
    expect(consumptionSeries(r, 1, now, 2).total).toBe(0.3);
  });
});
