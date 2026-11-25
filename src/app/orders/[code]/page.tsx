import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowUp, ChevronLeft, RotateCcw } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { OrderStepper } from '@/components/order-stepper';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { CompleteDialog } from '@/components/complete-dialog';
import { CancelOrderButton } from '@/components/cancel-order-button';
import { StartButton } from '@/components/order-card';
import { getDb } from '@/shared/db/client';
import {
  getBoard, getOrderByCode, getOrderProgress, getStepRecipe, getWorkflow, type OrderCard,
} from '@/modules/production';
import { timeline, type OrderEvent } from '@/modules/traceability';
import { listResources } from '@/modules/inventory';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { cn } from '@/lib/utils';

type Line = { resourceId: number; resourceName: string; unit: string; planned: number; actual: number };
type Visit = { stepId: number; stepName: string; visit: number; failed: boolean; at: string; lines: Line[] };

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: decodeURIComponent(code) };
}

export default async function OrderDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const db = getDb();
  const now = new Date();
  const order = getOrderByCode(db, decodeURIComponent(code), now);
  if (!order) notFound();

  const progress = getOrderProgress(db, order.id);
  const events = timeline(db, order.id);
  const visits = consumptionVisits(events);

  return (
    <>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />All orders
      </Link>
      <PageHeader
        title={order.code}
        description={<OrderMeta order={order} />}
        actions={<Actions order={order} />}
      />
      <div className="grid gap-8">
        <section aria-labelledby="progress-h" className="grid gap-3">
          <h2 id="progress-h" className="text-base font-semibold">Progress</h2>
          <OrderStepper progress={progress} status={order.status} />
        </section>

        <section aria-labelledby="consumption-h" className="grid gap-3">
          <h2 id="consumption-h" className="text-base font-semibold">Consumption</h2>
          {visits.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
              Nothing recorded yet. Usage is recorded when a step is completed or an inspection fails.
            </p>
          ) : (
            <Consumption visits={visits} />
          )}
        </section>

        <section aria-labelledby="timeline-h" className="grid gap-3">
          <h2 id="timeline-h" className="text-base font-semibold">Timeline</h2>
          <Timeline events={events} />
        </section>
      </div>
    </>
  );
}

function OrderMeta({ order }: { order: OrderCard }) {
  const due = order.late ? 'late' : order.atRisk ? 'risk' : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5 tabular-nums">
      <span className="text-foreground">{order.product}</span>
      <span aria-hidden>·</span>
      <span>Case {order.caseRef}</span>
      <span aria-hidden>·</span>
      <span>Qty {order.quantity}</span>
      <span aria-hidden>·</span>
      <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
        Due <time dateTime={order.dueDate}>{formatDate(order.dueDate)}</time>
        {due && <span className="ml-1.5 font-medium">{due === 'late' ? 'Late' : 'At risk'}</span>}
      </span>
      {order.priority === 'URGENT' && (
        <Badge variant="outline" className="border-foreground/25 font-semibold"><ArrowUp aria-hidden />Urgent</Badge>
      )}
      {order.reworkCount > 0 && (
        <Badge variant="outline" className="text-muted-foreground"><RotateCcw aria-hidden />Rework ×{order.reworkCount}</Badge>
      )}
      <StatusBadge status={order.status} />
    </span>
  );
}

/** Same rules as the board card, plus Cancel while the order is active. */
function Actions({ order }: { order: OrderCard }) {
  if (order.status !== 'ACTIVE' || order.stepId === null) return null;
  const db = getDb();
  const step = getStepRecipe(db, order.stepId);
  const steps = getWorkflow(db).map(({ id, name, sequence }) => ({ id, name, sequence }));
  const recipeIds = new Set(step.recipe.map((r) => r.resourceId));
  const resources = listResources(db)
    .filter((r) => recipeIds.has(r.id))
    .map(({ id, name, unit }) => ({ id, name, unit }));
  const column = getBoard(db, new Date()).find((c) => c.step.id === step.id);
  const inProgressCount = column?.inProgress.length ?? 0;
  return (
    <>
      {order.stage === 'WAITING' ? (
        <StartButton order={order} stepName={step.name} capacity={step.capacity}
          atCapacity={column?.atCapacity ?? false} inProgressCount={inProgressCount} />
      ) : step.isInspection ? (
        <>
          <CompleteDialog order={order} step={step} steps={steps} resources={resources} />
          <CompleteDialog order={order} step={step} steps={steps} resources={resources} mode="fail" />
        </>
      ) : (
        <CompleteDialog order={order} step={step} steps={steps} resources={resources} />
      )}
      <CancelOrderButton order={order} />
    </>
  );
}

function asLines(payload: Record<string, unknown>): Line[] {
  return Array.isArray(payload.lines) ? (payload.lines as Line[]) : [];
}

/** One entry per completed or failed visit, numbered per step (1st time, 2nd time…). */
function consumptionVisits(events: OrderEvent[]): Visit[] {
  const seen = new Map<number, number>();
  const out: Visit[] = [];
  for (const e of events) {
    if ((e.type !== 'COMPLETED_STEP' && e.type !== 'INSPECTION_FAILED') || e.stepId === null) continue;
    const visit = (seen.get(e.stepId) ?? 0) + 1;
    seen.set(e.stepId, visit);
    out.push({
      stepId: e.stepId, stepName: e.stepName ?? `Step ${e.stepId}`, visit,
      failed: e.type === 'INSPECTION_FAILED', at: e.at, lines: asLines(e.payload),
    });
  }
  return out;
}

function variance(planned: number, actual: number, unit: string): { text: string; tone: 'over' | 'none' } {
  const d = roundQty(actual - planned);
  if (d === 0) return { text: `0 ${unit}`, tone: 'none' };
  return { text: `${d > 0 ? '+' : '−'}${formatQty(Math.abs(d), unit)}`, tone: d > 0 ? 'over' : 'none' };
}

const th = 'px-3 py-2 font-normal';

function Consumption({ visits }: { visits: Visit[] }) {
  const multi = new Set(visits.filter((v) => v.visit > 1).map((v) => v.stepId));
  const totals = new Map<number, { name: string; unit: string; planned: number; actual: number }>();
  for (const v of visits) {
    for (const l of v.lines) {
      const t = totals.get(l.resourceId) ?? { name: l.resourceName, unit: l.unit, planned: 0, actual: 0 };
      t.planned += l.planned;
      t.actual += l.actual;
      totals.set(l.resourceId, t);
    }
  }
  return (
    <div className="grid gap-5">
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table aria-label="Consumption" className="w-full min-w-[40rem] text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={cn(th, 'text-left')}>Resource</th>
              <th scope="col" className={cn(th, 'text-right')}>Planned</th>
              <th scope="col" className={cn(th, 'text-right')}>Actual</th>
              <th scope="col" className={cn(th, 'text-right')}>Variance</th>
            </tr>
          </thead>
          {visits.map((v, i) => (
            <tbody key={i} className="border-b border-border last:border-0">
              <tr className="bg-muted/50">
                <th scope="colgroup" colSpan={4} className="px-3 py-1.5 text-left font-medium">
                  {v.stepName}
                  {multi.has(v.stepId) && <span className="font-normal text-muted-foreground"> · visit {v.visit}</span>}
                  <span className="font-normal text-muted-foreground">
                    {' '}· {v.failed ? 'failed inspection' : 'completed'} {formatDateTime(v.at)}
                  </span>
                </th>
              </tr>
              {v.lines.map((l) => {
                const d = variance(l.planned, l.actual, l.unit);
                return (
                  <tr key={l.resourceId} className="border-t border-border/60">
                    <th scope="row" className="px-3 py-2 text-left font-normal">{l.resourceName}</th>
                    <td className="px-3 py-2 text-right text-muted-foreground">{formatQty(l.planned, l.unit)}</td>
                    <td className="px-3 py-2 text-right">{formatQty(l.actual, l.unit)}</td>
                    <td className={cn('px-3 py-2 text-right', d.tone === 'over' ? 'text-risk' : 'text-muted-foreground')}>{d.text}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table aria-label="Totals per resource" className="w-full min-w-[40rem] text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={cn(th, 'text-left')}>Total by resource</th>
              <th scope="col" className={cn(th, 'text-right')}>Planned</th>
              <th scope="col" className={cn(th, 'text-right')}>Actual</th>
              <th scope="col" className={cn(th, 'text-right')}>Variance</th>
            </tr>
          </thead>
          <tbody>
            {[...totals.entries()].map(([id, t]) => {
              const planned = roundQty(t.planned);
              const actual = roundQty(t.actual);
              const d = variance(planned, actual, t.unit);
              return (
                <tr key={id} className="border-t border-border first:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">{t.name}</th>
                  <td className="px-3 py-2 text-right text-muted-foreground">{formatQty(planned, t.unit)}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatQty(actual, t.unit)}</td>
                  <td className={cn('px-3 py-2 text-right', d.tone === 'over' ? 'text-risk' : 'text-muted-foreground')}>{d.text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function describe(e: OrderEvent, next: OrderEvent | undefined): { text: string; merged: boolean } {
  const p = e.payload;
  switch (e.type) {
    case 'CREATED': return { text: 'Created', merged: false };
    case 'STARTED': return { text: `Started ${e.stepName ?? 'step'}`, merged: false };
    case 'COMPLETED_STEP': return { text: `Completed ${e.stepName ?? 'step'}`, merged: false };
    case 'INSPECTION_FAILED': {
      const reason = String(p.reason ?? '').trim();
      const back = next?.type === 'REWORK_SENT' ? String(next.payload.toStepName ?? '') : '';
      return {
        text: `Failed inspection${reason ? ` — ${reason}` : ''}${back ? ` → sent back to ${back}` : ''}`,
        merged: back !== '',
      };
    }
    case 'REWORK_SENT': return { text: `Sent back to ${String(p.toStepName ?? 'an earlier step')}`, merged: false };
    case 'FINISHED': return { text: 'Finished', merged: false };
    case 'CANCELLED': {
      const reason = String(p.reason ?? '').trim();
      return {
        text: `Cancelled${reason ? ` — ${reason}` : ''}${p.releasedReservation ? ' (reservation released)' : ''}`,
        merged: false,
      };
    }
  }
}

function Timeline({ events }: { events: OrderEvent[] }) {
  const rows: { id: number; text: string; actor: string | null; at: string }[] = [];
  for (let i = 0; i < events.length; i++) {
    const d = describe(events[i], events[i + 1]);
    rows.push({ id: events[i].id, text: d.text, actor: events[i].actor, at: events[i].at });
    if (d.merged) i++;
  }
  return (
    <ol aria-label="Timeline" className="grid rounded-lg border border-border bg-card">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border px-3 py-2.5 last:border-0">
          <span>{r.text}</span>
          <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
            {r.actor?.trim() || 'Unknown'} · <time dateTime={r.at}>{formatDateTime(r.at)}</time>
          </span>
        </li>
      ))}
    </ol>
  );
}
