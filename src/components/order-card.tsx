'use client';

import { useId, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUp, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { startStepAction } from '@/app/actions';
import type { OrderCard } from '@/modules/production';

import { formatDate } from '@/shared/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { CompleteDialog, type ResourceRef } from './complete-dialog';
import { MaterialShortBadge } from './material-short-badge';
import { useCan } from './permissions';

export type OrderCardProps = {
  /**
   * An active order. Its current operation (`order.operation`, with the recipe copied from its
   * product) feeds the Complete dialog; earlier operations of `order.route` are the rework targets.
   */
  order: OrderCard;
  resources: ResourceRef[];
  /** Column state, for the Start button. */
  atCapacity: boolean;
  inProgressCount: number;
};

/** One order on the board: who it is, how urgent, and the one thing to do next. */
export function OrderCardView({ order, resources, atCapacity, inProgressCount }: OrderCardProps) {
  const step = order.operation;
  const mayAct = useCan(step?.isInspection ? 'inspection.decide' : 'steps.run');
  if (!step) return null;
  const steps = order.route;
  const due = order.late ? 'late' : order.atRisk ? 'risk' : null;
  return (
    <article
      className={cn(
        'grid gap-1.5 rounded-md border border-border bg-card p-3 shadow-[0_1px_0_rgb(27_36_48/0.04)]',
        due === 'late' && 'border-l-2 border-l-late',
        due === 'risk' && 'border-l-2 border-l-risk',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link
          href={`/orders/${order.code}`}
          className="rounded-sm font-medium tabular-nums underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          {order.code}
        </Link>
        {order.priority === 'URGENT' && (
          <Badge variant="outline" className="border-foreground/25 font-semibold">
            <ArrowUp aria-hidden />
            Urgent
          </Badge>
        )}
      </div>

      <p className="line-clamp-2 leading-snug">{order.product}</p>

      <p className="flex flex-wrap items-center gap-x-1.5 text-[0.8125rem] text-muted-foreground tabular-nums">
        <span>Qty {order.quantity}</span>
        <span aria-hidden>·</span>
        <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
          Due <time dateTime={order.dueDate}>{formatDate(order.dueDate)}</time>
        </span>
        {due && (
          <span className={cn('font-medium', due === 'late' ? 'text-late' : 'text-risk')}>
            {due === 'late' ? 'Late' : 'At risk'}
          </span>
        )}
      </p>

      {(order.reworkCount > 0 || order.shortages.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {order.shortages.length > 0 && <MaterialShortBadge />}
          {order.reworkCount > 0 && (
            <Badge variant="outline" className="text-muted-foreground">
              <RotateCcw aria-hidden />
              Rework ×{order.reworkCount}
            </Badge>
          )}
        </div>
      )}

      {/* Inspection steps belong to QA, the rest to operators (ADR-30). Others see the card only. */}
      {mayAct && <div className="mt-1.5 flex gap-2 *:flex-1">
        {order.stage === 'WAITING' ? (
          <StartButton order={order} stepName={step.name} capacity={step.capacity}
            atCapacity={atCapacity} inProgressCount={inProgressCount} />
        ) : step.isInspection ? (
          <>
            <CompleteDialog order={order} step={step} steps={steps} resources={resources} />
            <CompleteDialog order={order} step={step} steps={steps} resources={resources} mode="fail" />
          </>
        ) : (
          <CompleteDialog order={order} step={step} steps={steps} resources={resources} />
        )}
      </div>}
    </article>
  );
}

export function StartButton({
  order, stepName, capacity, atCapacity, inProgressCount,
}: { order: OrderCard; stepName: string; capacity: number; atCapacity: boolean; inProgressCount: number }) {
  const router = useRouter();
  const reasonId = useId();
  const [pending, startTransition] = useTransition();

  function start() {
    startTransition(async () => {
      const res = await startStepAction(order.id, order.version);
      if (res.ok) {
        toast.success(res.message);
        return;
      }
      // Usually someone else got there first ("This order changed — refreshed."): re-read the board.
      toast.error(res.error);
      router.refresh();
    });
  }

  if (atCapacity) {
    const reason = `${stepName} is at capacity (${inProgressCount}/${capacity})`;
    // A disabled button gets no pointer or focus events, so the tooltip hangs off a focusable wrapper.
    return (
      <Tooltip>
        <TooltipTrigger
          render={<span tabIndex={0} data-testid="start-disabled-reason" className="flex rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/30" />}
        >
          <Button size="sm" className="w-full" disabled aria-label={`Start ${order.code}`} aria-describedby={reasonId}>
            Start
          </Button>
          <span id={reasonId} className="sr-only">{reason}</span>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Button size="sm" onClick={start} disabled={pending} aria-label={`Start ${order.code}`}>
      {pending ? 'Starting…' : 'Start'}
    </Button>
  );
}
