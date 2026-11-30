import type { OrderCard } from '@/modules/production';

/**
 * How many steps of the item's own route are done (all of them once finished). A step waiting for
 * the customer's approval is done (ADR-43): its work is finished, only the answer is missing.
 */
export function stepsDone(o: OrderCard): number {
  if (o.route.length === 0) return 0;
  if (o.status === 'COMPLETED') return o.route.length;
  const at = Math.max(0, o.operation ? o.route.findIndex((r) => r.id === o.operation!.id) : 0);
  return o.stage === 'APPROVAL' ? at + 1 : at;
}

/** Where an item is, in words: the step and how far along its route that is. */
export function whereText(o: OrderCard): string {
  if (o.status === 'COMPLETED') return 'Finished';
  if (o.status === 'CANCELLED') return 'Cancelled';
  if (!o.stepName) return 'Waiting to start';
  if (o.stage === 'APPROVAL') return `Waiting for your approval of ${o.stepName} · step ${stepsDone(o)} of ${o.route.length} done`;
  const at = `${o.stage === 'IN_PROGRESS' ? 'In progress at' : 'Waiting for'} ${o.stepName}`;
  return `${at} · step ${stepsDone(o) + 1} of ${o.route.length}`;
}
