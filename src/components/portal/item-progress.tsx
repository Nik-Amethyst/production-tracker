import type { OrderCard } from '@/modules/production';
import { stepsDone } from '@/lib/item-progress';
import { cn } from '@/lib/utils';

export { stepsDone, whereText } from '@/lib/item-progress';

/**
 * One segment per step of the item's own route: done, current, still to come. Decorative; the
 * words beside it (`whereText`) say the same thing.
 */
export function StepPips({ order: o, className }: { order: OrderCard; className?: string }) {
  const done = stepsDone(o);
  // Waiting for approval (ADR-43): that step's work is done, but it is still where the item is, so
  // it gets the accent, and the next step is not shown as current.
  const approvalAt = o.stage === 'APPROVAL' ? done - 1 : -1;
  return (
    <span aria-hidden className={cn('flex gap-1', className)}>
      {o.route.map((r, i) => (
        <span key={r.id} title={r.name} className={cn(
          'h-1.5 flex-1 rounded-full',
          i === approvalAt ? 'bg-primary'
            : i < done ? 'bg-done'
              : i === done && o.status === 'ACTIVE' && approvalAt < 0 ? 'bg-foreground/60' : 'bg-foreground/12',
        )} />
      ))}
    </span>
  );
}
