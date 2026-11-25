export function formatQty(q: number, unit: string): string {
  const n = Number(q.toFixed(3)); // drops trailing zeros
  return `${n} ${unit}`;
}

const dateFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const timeFmt = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC',
});

/** `YYYY-MM-DD` -> "23 Nov 2026". */
export function formatDate(d: string): string {
  return dateFmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
}

/** ISO-8601 UTC -> "23 Nov 2026, 14:05" (UTC). */
export function formatDateTime(iso: string): string {
  const dt = new Date(iso);
  return `${dateFmt.format(dt)}, ${timeFmt.format(dt)}`;
}
