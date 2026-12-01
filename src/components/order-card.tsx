'use client';

import { useId } from 'react';
import Link from 'next/link';
import { ArrowUp, RotateCcw, UserRound } from 'lucide-react';
import type { LabourOption, MachineOption, OrderCard, StepDef } from '@/modules/production';

import { formatDate } from '@/shared/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { CompleteDialog, type ResourceRef } from './complete-dialog';
import { MaterialShortBadge } from './material-short-badge';
import { StartDialog } from './start-dialog';
import { useCan } from './permissions';

export type OrderCardProps = {
  /**
   * An active order. Its current operation (`order.operation`, with the recipe copied from its
   * product) feeds the Complete dialog; earlier operations of `order.route` are the rework targets.
   */
  order: OrderCard;
  resources: ResourceRef[];
  /** Every active person, for the Start dialog (ADR-32). */
  labour: LabourOption[];
  /** Every active machine at a station; the Start dialog keeps those this step can use (ADR-34). */
  machines: MachineOption[];
  /** Column state, for the Start button. */
  atCapacity: boolean;
  inProgressCount: number;
  /** Where the order code links: the full app's order page unless the simple app passes its own. */
  href?: string;
  /** The customer portal (ADR-40): no staff names, machines or stock warnings. */
  customerView?: boolean;
};

/** One order on the board: who it is, how urgent, and the one thing to do next. */
export function OrderCardView({ order, resources, labour, machines, atCapacity, inProgressCount, href, customerView = false }: OrderCardProps) {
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
          href={href ?? `/orders/${order.code}`}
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
      {order.parent && !customerView && <p className="-mt-1 text-[0.8125rem] text-muted-foreground" data-testid="card-parent">Part for {order.parent.code}</p>}
      {order.customerOrder && order.customerOrder.items > 1 && !customerView && (
        <p className="-mt-1 text-[0.8125rem] text-muted-foreground" data-testid="card-customer-order">
          Item {order.customerOrder.item} of {order.customerOrder.items} in {order.customerOrder.code}
        </p>
      )}
      {order.customer && !customerView && <p className="-mt-1 truncate text-[0.8125rem] text-muted-foreground" data-testid="card-customer">{order.customer.name}</p>}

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

      {order.labour && !customerView && (
        <p className="flex items-center gap-1.5 text-[0.8125rem]" data-testid="labour">
          <UserRound aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="sr-only">Worked on by </span>{order.labour.name}
          {order.machine && <>{' '}<span className="text-muted-foreground">on <span className="font-mono">{order.machine.code}</span></span></>}
        </p>
      )}

      {(order.reworkCount > 0 || (order.shortages.length > 0 && !customerView)) && (
        <div className="flex flex-wrap gap-1.5">
          {order.shortages.length > 0 && !customerView && <MaterialShortBadge />}
          {order.reworkCount > 0 && (
            <Badge variant="outline" className="text-muted-foreground">
              <RotateCcw aria-hidden />
              Rework ×{order.reworkCount}
            </Badge>
          )}
        </div>
      )}

      {/* ADR-43: the step's work is done and waits for the customer; nothing to start or complete. */}
      {order.stage === 'APPROVAL' && (
        <p data-testid="awaiting-approval" className="mt-1 rounded-md border border-primary/40 px-2 py-1.5 text-[0.8125rem] font-medium">
          {customerView ? 'Waiting for your approval' : 'Waiting for customer approval'}
        </p>
      )}

      {/* Inspection steps belong to QA, the rest to operators (ADR-30). Others see the card only. */}
      {mayAct && order.stage !== 'APPROVAL' && <div className="mt-1.5 flex gap-2 *:flex-1">
        {order.stage === 'WAITING' ? (
          <StartButton order={order} step={step} resources={resources} labour={labour} machines={machines}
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

/** Start, or why not: a full station disables it; otherwise the dialog asks who does the step. */
export function StartButton({
  order, step, resources, labour, machines, atCapacity, inProgressCount,
}: {
  order: OrderCard; step: StepDef; resources: ResourceRef[]; labour: LabourOption[]; machines: MachineOption[];
  atCapacity: boolean; inProgressCount: number;
}) {
  const reasonId = useId();
  // ADR-47: a step that uses components waits for the sub-orders making them.
  if (atCapacity || order.waitingFor.length > 0) {
    const reason = order.waitingFor.length > 0
      ? `Waits for ${order.waitingFor.join(', ')} to make its parts`
      : `${step.name} is at capacity (${inProgressCount}/${step.capacity})`;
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
  return <StartDialog order={order} step={step} resources={resources} labour={labour} machines={machines} />;
}
