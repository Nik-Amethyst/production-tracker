import { roundQty } from '@/shared/qty';
import { formatDayMonth } from '@/shared/format';

export type ConsumptionRow = { day: string; resourceId: number; quantity: number };
export type SeriesPoint = { day: string; label: string; quantity: number };
export type ConsumptionSeries = { points: SeriesPoint[]; total: number };

const pad = (n: number) => String(n).padStart(2, '0');

/** `n` local calendar days ending with `now`'s day, oldest first (the same local-date basis as getConsumptionByDay). */
export function lastDays(now: Date, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    // Date(y, m, d - i) normalises month/year rollover and is DST-safe (no 24h arithmetic).
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  return out;
}

/** One resource's daily series over the last `days` local days, gaps filled with 0, plus the window total. */
export function consumptionSeries(
  rows: ConsumptionRow[], resourceId: number, now: Date, days = 14,
): ConsumptionSeries {
  const byDay = new Map<string, number>();
  for (const r of rows) {
    if (r.resourceId === resourceId) byDay.set(r.day, roundQty((byDay.get(r.day) ?? 0) + r.quantity));
  }
  const points = lastDays(now, days).map((day) => ({
    day, label: formatDayMonth(day), quantity: byDay.get(day) ?? 0,
  }));
  return { points, total: roundQty(points.reduce((s, p) => s + p.quantity, 0)) };
}
