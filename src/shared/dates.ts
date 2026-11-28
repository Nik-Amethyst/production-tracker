/**
 * Calendar dates as `YYYY-MM-DD`, in the server's local timezone like due dates (ADR-35).
 */
export type PeriodUnit = 'DAY' | 'MONTH' | 'YEAR';
export const PERIOD_UNITS: readonly PeriodUnit[] = ['DAY', 'MONTH', 'YEAR'];

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar date of an instant. */
export function localYmd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A real calendar date in YYYY-MM-DD form (no 2027-02-30). */
export function isYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * `ymd` plus a shelf life. Months and years keep the day of the month and clamp to the month's
 * last day: 2026-11-29 + 6 months = 2027-05-29; 2026-08-31 + 6 months = 2027-02-28.
 */
export function addPeriod(ymd: string, amount: number, unit: PeriodUnit): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (unit === 'DAY') {
    const dt = new Date(Date.UTC(y, m - 1, d + amount));
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  }
  const months = unit === 'YEAR' ? amount * 12 : amount;
  const index = y * 12 + (m - 1) + months;
  const ty = Math.floor(index / 12);
  const tm = index % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${pad(tm + 1)}-${pad(Math.min(d, last))}`;
}

/** A lot or device is usable through the end of its expiry date. */
export function isExpired(expiresOn: string | null | undefined, now: Date): boolean {
  return !!expiresOn && localYmd(now) > expiresOn;
}

/** "6 months", "1 year", "90 days". */
export function periodText(amount: number, unit: PeriodUnit): string {
  const word = { DAY: 'day', MONTH: 'month', YEAR: 'year' }[unit];
  return `${amount} ${word}${amount === 1 ? '' : 's'}`;
}
