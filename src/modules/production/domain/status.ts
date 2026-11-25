import type { OrderStatus, Priority } from './machine';

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** ACTIVE and now is after the end of dueDate's day, in the server's local timezone. */
export function isLate(o: { status: OrderStatus; dueDate: string }, now: Date): boolean {
  if (o.status !== 'ACTIVE') return false;
  const [y, m, d] = parts(o.dueDate);
  return now.getTime() >= new Date(y, m - 1, d + 1).getTime();
}

/** ACTIVE, not late, due within 2 local calendar days, and not yet at the final two steps. */
export function isAtRisk(
  o: { status: OrderStatus; dueDate: string; stepSequence: number | null },
  now: Date,
  totalSteps: number,
): boolean {
  if (o.status !== 'ACTIVE' || o.stepSequence === null || isLate(o, now)) return false;
  const limit = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2));
  return o.dueDate <= limit && o.stepSequence < totalSteps - 1;
}

/** R10: URGENT first, then dueDate ascending, then code ascending. */
export function compareForColumn(
  a: { priority: Priority; dueDate: string; code: string },
  b: { priority: Priority; dueDate: string; code: string },
): number {
  if (a.priority !== b.priority) return a.priority === 'URGENT' ? -1 : 1;
  if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}
