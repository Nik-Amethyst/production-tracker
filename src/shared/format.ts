export function formatQty(q: number, unit: string): string {
  const n = Number(q.toFixed(3)); // drops trailing zeros
  return `${n} ${unit}`;
}

/** `YYYY-MM-DD` -> "23 Nov 2026". Date-only: always UTC so it never shifts a day. */
export function formatDate(d: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
}

/** `YYYY-MM-DD` -> "23 Nov" (no year), for compact sentences like "late (due 23 Nov)". UTC like formatDate. */
export function formatDayMonth(d: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
}

/** ISO-8601 UTC -> "23 Nov 2026, 14:05" in the server's local timezone. */
export function formatDateTime(iso: string): string {
  const dt = new Date(iso);
  // Formatters built per call so a changed TZ is honoured.
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${date.format(dt)}, ${time.format(dt)}`;
}
