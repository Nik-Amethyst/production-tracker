import type { OrderCard } from '@/modules/production';
import { cn } from '@/lib/utils';

/** How many steps of the item's own route are done (all of them once finished). */
export function stepsDone(o: OrderCard): number {
  if (o.route.length === 0) return 0;
  if (o.status === 'COMPLETED') return o.route.length;
  return Math.max(0, o.operation ? o.route.findIndex((r) => r.id === o.operation!.id) : 0);
}

/** Where an item is, in words: the step and how far along its route that is. */
export function whereText(o: OrderCard): string {
  if (o.status === 'COMPLETED') return 'Finished';
  if (o.status === 'CANCELLED') return 'Cancelled';
  if (!o.stepName) return 'Waiting to start';
  const at = o.stage === 'APPROVAL' ? `Waiting for your approval of ${o.stepName}`
    : `${o.stage === 'IN_PROGRESS' ? 'In progress at' : 'Waiting for'} ${o.stepName}`;
  return `${at} · step ${stepsDone(o) + 1} of ${o.route.length}`;
}

/**
 * One segment per step of the item's own route: done, current, still to come. Decorative; the
 * words beside it (`whereText`) say the same thing.
 */
export function StepPips({ order: o, className }: { order: OrderCard; className?: string }) {
  const done = stepsDone(o);
  return (
    <span aria-hidden className={cn('flex gap-1', className)}>
      {o.route.map((r, i) => (
        <span key={r.id} title={r.name} className={cn(
          'h-1.5 flex-1 rounded-full',
          i < done ? 'bg-done' : i === done && o.status === 'ACTIVE' ? 'bg-foreground/60' : 'bg-foreground/12',
        )} />
      ))}
    </span>
  );
}
