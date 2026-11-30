/**
 * How an order stands against its needed-by date, in the customer's words (ADR-42). Research on
 * order tracking puts "is it on time?" first, so the portal shows this instead of a bare "Active".
 */
/** APPROVAL (ADR-43): the customer has to act before the order can move on. */
export type Health = 'APPROVAL' | 'LATE' | 'AT_RISK' | 'ON_TRACK' | 'FINISHED' | 'CANCELLED';

type Item = { status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED'; late: boolean; atRisk: boolean; stage?: string | null };

export const HEALTH_LABEL: Record<Health, string> = {
  APPROVAL: 'Needs your approval', LATE: 'Late', AT_RISK: 'At risk', ON_TRACK: 'On track', FINISHED: 'Finished', CANCELLED: 'Cancelled',
};

/** One item (production order): late and at risk only while it is still being made. */
export function itemHealth(o: Item): Health {
  if (o.status === 'COMPLETED') return 'FINISHED';
  if (o.status === 'CANCELLED') return 'CANCELLED';
  if (o.stage === 'APPROVAL') return 'APPROVAL';
  return o.late ? 'LATE' : o.atRisk ? 'AT_RISK' : 'ON_TRACK';
}

const RANK: Health[] = ['APPROVAL', 'LATE', 'AT_RISK', 'ON_TRACK', 'FINISHED', 'CANCELLED'];

/**
 * A whole order: its worst unfinished item. Finished once every item is finished or cancelled
 * with at least one finished; cancelled only when every item was.
 */
export function orderHealth(items: Item[]): Health {
  if (items.length === 0) return 'CANCELLED';
  const hs = items.map(itemHealth);
  if (hs.every((h) => h === 'CANCELLED')) return 'CANCELLED';
  return RANK.find((h) => hs.includes(h)) ?? 'ON_TRACK';
}

/** Sort key for "what to look at first": your approval, late, at risk, on track, then the rest. */
export const healthRank = (h: Health) => RANK.indexOf(h);
