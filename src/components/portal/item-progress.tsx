import type { OrderCard } from '@/modules/production';
import { stepsDone } from '@/lib/item-progress';

export { stepsDone, whereText } from '@/lib/item-progress';
import { cn } from '@/lib/utils';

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
