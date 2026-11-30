import { ApprovalPanel } from '@/components/approval-panel';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowUp, ChevronLeft, PanelsTopLeft } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import {
  getBoard, getLabourOptions, getMachineOptions, getOrderByCode, getOrderProgress, type OrderCard,
} from '@/modules/production';
import { getFreeLots, listResources } from '@/modules/inventory';
import { timeline } from '@/modules/traceability';
import { consumptionVisits, historyRows, safeDecode } from '@/lib/order-history';
import { CompleteDialog } from '@/components/complete-dialog';
import { StartButton } from '@/components/order-card';
import { OrderStepper } from '@/components/order-stepper';
import { StatusBadge } from '@/components/status-badge';
import { MaterialShortBadge } from '@/components/material-short-badge';
import { Badge } from '@/components/ui/badge';
import { Section } from '@/components/work/section';
import { can, type Role } from '@/modules/identity';
import { requireStaff } from '@/lib/session';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { cn } from '@/lib/utils';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: safeDecode(code) ?? 'Order not found' };
}

/**
 * One order in the simple app: where it is, the one thing to do next, and what it has used
 * against plan. The full record (instructions, lots, device history) stays in the full app.
 */
export default async function WorkOrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const user = await requireStaff();
  const db = getDb();
  const decoded = safeDecode(code);
  const order = decoded === null ? null : getOrderByCode(db, decoded, new Date());
  if (!order) notFound();

  const progress = getOrderProgress(db, order.id);
  const events = timeline(db, order.id);
  const history = historyRows(events).slice().reverse();

  // Used vs plan per resource, over every completed step (and failed inspection) so far.
  const totals = new Map<number, { name: string; unit: string; planned: number; actual: number }>();
  for (const v of consumptionVisits(events)) {
    for (const l of v.lines) {
      const t = totals.get(l.resourceId) ?? { name: l.resourceName, unit: l.unit, planned: 0, actual: 0 };
      t.planned += l.planned;
      t.actual += l.actual;
      totals.set(l.resourceId, t);
    }
  }
  // What the current step will use, from the recipe copied onto the order.
  const byId = new Map(listResources(db, { includeArchived: true }).map((r) => [r.id, r]));
  const next = (order.status === 'ACTIVE' ? order.operation?.recipe ?? [] : []).map((r) => {
    const res = byId.get(r.resourceId);
    return { id: r.resourceId, name: res?.name ?? '?', unit: res?.unit ?? '', quantity: roundQty(r.quantityPerUnit * order.quantity) };
  });

  const due = order.status === 'ACTIVE' ? (order.late ? 'late' : order.atRisk ? 'risk' : null) : null;

  return (
    <div className="grid gap-5">
      <div className="flex items-center justify-between gap-3">
        <Link href="/work/orders" className="inline-flex min-h-9 items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
          <ChevronLeft aria-hidden className="size-4" />Orders
        </Link>
        <Link href={`/orders/${encodeURIComponent(order.code)}`} className="inline-flex min-h-9 items-center gap-1.5 text-[0.8125rem] text-muted-foreground hover:text-foreground">
          <PanelsTopLeft aria-hidden className="size-4" />Full record
        </Link>
      </div>

      <header className="grid gap-1.5">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-[-0.01em]">
          <span className="tabular-nums">{order.code}</span>
          <StatusBadge status={order.status} />
          {order.priority === 'URGENT' && <Badge variant="outline" className="border-foreground/25 font-semibold"><ArrowUp aria-hidden />Urgent</Badge>}
          {order.shortages.length > 0 && <MaterialShortBadge />}
        </h1>
        <p className="text-lg">{order.product} <span className="text-muted-foreground">× {order.quantity}</span></p>
        <p className="flex flex-wrap gap-x-2 text-muted-foreground tabular-nums">
          {order.customer && <span data-testid="order-customer">{order.customer.name}</span>}
          {order.caseRef.trim() !== '' && <span>· Case {order.caseRef}</span>}
          <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
            · Due <time dateTime={order.dueDate}>{formatDate(order.dueDate)}</time>
            {due && <span className="font-medium"> · {due === 'late' ? 'Late' : 'At risk'}</span>}
          </span>
        </p>
        {order.deviceIds.length > 0 && (
          <p data-testid="device-ids" className="text-[0.8125rem]">
            {order.tracking === 'SERIAL' ? 'Serials' : 'Lot'} <span className="font-mono">{order.deviceIds.join(', ')}</span>
          </p>
        )}
      </header>

      <NowCard order={order} role={user.role} />

      <Section id="progress" title="Progress">
        <OrderStepper progress={progress} status={order.status} />
      </Section>

      <Section id="used" title="Used vs plan" note="Every resource recorded so far, against what the recipe planned.">
        {totals.size === 0 ? (
          <p className="text-muted-foreground">Nothing used yet. Usage is recorded when a step is completed.</p>
        ) : (
          <ul aria-label="Used vs plan" className="grid gap-3">
            {[...totals.entries()].map(([id, t]) => {
              const planned = roundQty(t.planned);
              const actual = roundQty(t.actual);
              const over = actual > planned;
              const scale = Math.max(planned, actual, Number.EPSILON);
              return (
                <li key={id} className="grid gap-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{t.name}</span>
                    <span className="tabular-nums">
                      <span className={cn('font-semibold', over && 'text-risk')}>{formatQty(actual, t.unit)}</span>
                      <span className="text-muted-foreground"> of {formatQty(planned, t.unit)} planned</span>
                    </span>
                  </span>
                  <span aria-hidden className="h-2 overflow-hidden rounded-full bg-foreground/10">
                    <span className={cn('block h-full rounded-full', over ? 'bg-risk' : 'bg-foreground/60')}
                      style={{ width: `${Math.round((actual / scale) * 100)}%` }} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {next.length > 0 && (
          <div className="mt-4 border-t border-border pt-3">
            <h3 className="mb-1.5 text-[0.8125rem] font-medium text-muted-foreground">{order.operation?.name} will use</h3>
            <ul aria-label="Planned for this step" className="grid gap-1 tabular-nums">
              {next.map((r) => (
                <li key={r.id} className="flex justify-between gap-2"><span>{r.name}</span><span>{formatQty(r.quantity, r.unit)}</span></li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section id="history" title="History" note="Newest first.">
        <ol aria-label="History" className="grid divide-y divide-border">
          {history.map((r) => (
            <li key={r.id} className="grid gap-0.5 py-2">
              <span>
                {r.text}{r.doneBy && <> — <span className="font-medium">{r.doneBy}</span></>}
                {r.machine && <> on <span className="font-mono text-[0.8125rem]">{r.machine}</span></>}
              </span>
              <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
                {r.doneBy ? `recorded by ${r.recordedBy}` : r.recordedBy} · <time dateTime={r.at}>{formatDateTime(r.at)}</time>
              </span>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

/** Where the order is and the one action it needs, with the same dialogs and rules as the board. */
function NowCard({ order, role }: { order: OrderCard; role: Role }) {
  const step = order.operation;
  if (order.status !== 'ACTIVE' || !step) {
    return (
      <p className="rounded-lg border border-border bg-card px-4 py-3 text-muted-foreground">
        {order.status === 'COMPLETED' ? 'Finished: every step is done.' : 'Cancelled: no more steps run.'}
      </p>
    );
  }
  if (order.stage === 'APPROVAL') return <ApprovalPanel order={order} stepName={step.name} mode="staff" />;
  const db = getDb();
  const recipeIds = new Set(step.recipe.map((r) => r.resourceId));
  const freeLots = getFreeLots(db);
  const resources = listResources(db, { includeArchived: true })
    .filter((r) => recipeIds.has(r.id))
    .map(({ id, name, unit, kind }) => ({ id, name, unit, kind, lots: freeLots.get(id) }));
  const column = getBoard(db, new Date()).find((c) => c.step.id === step.stationId);
  // Inspection belongs to QA, other steps to operators (ADR-30): others see where it is, not the buttons.
  const mayAct = can(role, step.isInspection ? 'inspection.decide' : 'steps.run');
  return (
    <section aria-labelledby="now-h" className="grid gap-3 rounded-lg border border-foreground/30 bg-card p-4">
      <div>
        <h2 id="now-h" className="text-base font-semibold">
          {order.stage === 'IN_PROGRESS' ? 'In progress' : 'Waiting'}: {step.name}
        </h2>
        <p className="text-muted-foreground">
          {order.stage === 'IN_PROGRESS'
            ? <>{order.labour ? order.labour.name : 'Someone'} is on it{order.machine && <> on <span className="font-mono">{order.machine.code}</span></>}.</>
            : column?.atCapacity ? `${step.name} is full; it can start when a slot frees up.` : 'Ready to start.'}
          {!mayAct && <> {step.isInspection ? 'QA runs this step.' : 'An operator runs this step.'}</>}
        </p>
      </div>
      {mayAct && (
      <div className="flex flex-wrap gap-2 *:min-w-36 *:flex-1">
        {order.stage === 'WAITING' ? (
          <StartButton order={order} step={step} resources={resources} labour={getLabourOptions(db)} machines={getMachineOptions(db)}
            atCapacity={column?.atCapacity ?? false} inProgressCount={column?.inProgress.length ?? 0} />
        ) : step.isInspection ? (
          <>
            <CompleteDialog order={order} step={step} steps={order.route} resources={resources} />
            <CompleteDialog order={order} step={step} steps={order.route} resources={resources} mode="fail" />
          </>
        ) : (
          <CompleteDialog order={order} step={step} steps={order.route} resources={resources} />
        )}
      </div>
      )}
    </section>
  );
}
