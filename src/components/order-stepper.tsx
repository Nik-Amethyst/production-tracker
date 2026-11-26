import { Check, X } from 'lucide-react';
import type { OrderStatus, StepInfo } from '@/modules/production';
import { cn } from '@/lib/utils';

type Progress = { step: Pick<StepInfo, 'id' | 'name'>; state: 'done' | 'current' | 'upcoming'; visits: number };

/** The order's own route in order: done, current, upcoming; "×2" where an operation was visited twice. */
export function OrderStepper({ progress, status }: { progress: Progress[]; status: OrderStatus }) {
  const cancelled = status === 'CANCELLED';
  return (
    <ol aria-label="Progress" className="grid gap-2 sm:auto-cols-fr sm:grid-flow-col">
      {progress.map(({ step, state, visits }, i) => {
        const stoppedHere = cancelled && state === 'current';
        const label = stoppedHere ? 'Cancelled here' : state === 'done' ? 'Done' : state === 'current' ? 'Current' : 'Upcoming';
        return (
          <li
            key={step.id}
            aria-current={state === 'current' && !cancelled ? 'step' : undefined}
            className={cn(
              'grid content-start gap-1 rounded-md border px-2.5 py-2 text-[0.8125rem]',
              state === 'done' && 'border-done/30 bg-card',
              state === 'current' && !cancelled && 'border-foreground/60 bg-card',
              stoppedHere && 'border-late/50 bg-card',
              state === 'upcoming' && 'border-dashed border-border text-muted-foreground',
            )}
          >
            <span className="flex items-center justify-between gap-1 tabular-nums text-muted-foreground">
              <span>{i + 1}</span>
              {visits > 1 && <span className="font-medium text-foreground" title={`Visited ${visits} times`}>×{visits}</span>}
            </span>
            <span className={cn('font-medium leading-snug', state !== 'upcoming' && 'text-foreground')}>{step.name}</span>
            <span className={cn(
              'flex items-center gap-1 text-xs',
              state === 'done' ? 'text-done' : stoppedHere ? 'text-late' : 'text-muted-foreground',
            )}>
              {state === 'done' && <Check aria-hidden className="size-3" />}
              {stoppedHere && <X aria-hidden className="size-3" />}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
