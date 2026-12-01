import Link from 'next/link';
import { ExpiryText } from '@/components/expiry-text';
import { periodText } from '@/shared/dates';
import { notFound } from 'next/navigation';
import { ArrowUp, ChevronLeft, FileText, RotateCcw } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { IfCan } from '@/components/permissions';
import { PageHeader } from '@/components/page-header';
import { OrderStepper } from '@/components/order-stepper';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { CompleteDialog } from '@/components/complete-dialog';
import { CancelOrderButton } from '@/components/cancel-order-button';
import { ApprovalPanel } from '@/components/approval-panel';
import { StartButton } from '@/components/order-card';
import { MaterialShortBadge } from '@/components/material-short-badge';
import { CustomerOrderDetail } from '@/components/customer-order-detail';
import { getDb } from '@/shared/db/client';
import {
  getBoard, getCustomerOrder, getLabourOptions, getMachineOptions, getOrderByCode, getOrderProgress, stepsText, type OrderCard, type StepInfo,
} from '@/modules/production';
import { timeline, type OrderEvent } from '@/modules/traceability';
import { consumptionVisits, historyRows, safeDecode, type Visit } from '@/lib/order-history';
import { getFreeLots, getOrderLots, listResources, type LotUse } from '@/modules/inventory';
import { LotLink } from '@/components/lot-link';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { cn } from '@/lib/utils';


/**
 * The sub-orders making this order's components (ADR-47), and which step uses each. A step that
 * uses components starts once every sub-order for it is finished.
 */
function Parts({ order }: { order: OrderCard }) {
  return (
    <section aria-labelledby="parts-h" className="grid gap-2">
      <h2 id="parts-h" className="text-base font-semibold">Parts made for this order</h2>
      {order.waitingFor.length > 0 && (
        <p className="text-risk">{order.stepName} waits for {order.waitingFor.join(', ')} to finish.</p>
      )}
      <ul aria-label="Sub-orders" className="grid gap-1">
        {order.subOrders.map((s) => {
          const step = order.route.find((r) => r.id === s.operationId);
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={`/orders/${encodeURIComponent(s.code)}`} className="font-medium underline-offset-3 hover:underline">{s.code}</Link>
              <span>{s.product} × {s.quantity}</span>
              <span className="text-muted-foreground">{s.status === 'ACTIVE' ? 'Active' : s.status === 'COMPLETED' ? 'Completed' : 'Cancelled'} · for {step?.name ?? 'a step'} · {s.location}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: safeDecode(code) ?? 'Order not found' };
}

export default async function OrderDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const db = getDb();
  const now = new Date();
  const decoded = safeDecode(code);
  // A customer order (CO-…) is the order the customer placed; its items are its sub-orders (ADR-49).
  const group = decoded !== null && /^CO-/i.test(decoded) ? getCustomerOrder(db, decoded, now) : null;
  if (group) return <CustomerOrderDetail group={group} />;
  const order = decoded === null ? null : getOrderByCode(db, decoded, now);
  if (!order) notFound();

  const progress = getOrderProgress(db, order.id);
  const events = timeline(db, order.id);
  const visits = consumptionVisits(events);
  const lots = getOrderLots(db, order.id);

  return (
    <>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />All orders
      </Link>
      <PageHeader
        title={order.code}
        description={<OrderMeta order={order} />}
        actions={(
          <>
            <Actions order={order} />
            <Link href={`/orders/${encodeURIComponent(order.code)}/record`} className={buttonVariants({ variant: 'outline' })}>
              <FileText aria-hidden />History record
            </Link>
          </>
        )}
      />
      <div className="grid gap-8">
        {order.status === 'ACTIVE' && order.stage === 'APPROVAL' && order.operation && (
          <ApprovalPanel order={order} stepName={order.operation.name} mode="staff" />
        )}
        {order.shortages.length > 0 && (
          <section aria-labelledby="short-h" className="grid gap-2 rounded-lg border border-risk/40 bg-card px-4 py-3">
            <h2 id="short-h" className="font-semibold text-risk">Material out of stock</h2>
            <p className="text-muted-foreground">
              This order still needs more than is available now. The steps named below can&apos;t start
              until a receipt covers it; the steps before them can.
            </p>
            <ul aria-label="Short materials" className="grid gap-1 tabular-nums">
              {order.shortages.map((x) => (
                <li key={x.resourceId}>
                  <span className="font-medium">{x.name}</span>: needs {formatQty(x.need, x.unit)},{' '}
                  {formatQty(x.available, x.unit)} available
                  {x.steps.length > 0 && <span className="text-muted-foreground"> · needed at {stepsText(x.steps)}</span>}
                </li>
              ))}
            </ul>
            <IfCan permission="receipts.manage">
              <Link href="/receipts/new" className="w-fit font-medium text-primary underline-offset-3 hover:underline">
                Receive stock
              </Link>
            </IfCan>
          </section>
        )}
        {order.subOrders.length > 0 && <Parts order={order} />}
        <section aria-labelledby="progress-h" className="grid gap-3">
          <h2 id="progress-h" className="text-base font-semibold">Progress</h2>
          <OrderStepper progress={progress} status={order.status} />
        </section>

        <section aria-labelledby="instructions-h" className="grid gap-3">
          <h2 id="instructions-h" className="text-base font-semibold">Instructions</h2>
          <Instructions steps={progress.map((p) => p.step)} />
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

        <section aria-labelledby="lots-h" className="grid gap-3">
          <h2 id="lots-h" className="text-base font-semibold">Material lots</h2>
          {lots.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
              No material used yet. Each step takes material from the oldest lot first.
            </p>
          ) : (
            <>
              {lots.some((l) => l.onHold) && (
                <p role="note" className="rounded-md border border-late/40 bg-card px-3 py-2.5">
                  <span className="font-medium text-late">This order used a lot that is on hold.</span>{' '}
                  Open the lot to see why before releasing the order.
                </p>
              )}
              <Lots lots={lots} />
            </>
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
      {order.customer && (
        <>
          <span data-testid="order-customer">{order.customer.name}</span>
          <span aria-hidden>·</span>
        </>
      )}
      {order.parent && (
        <>
          <span data-testid="parent-order">Makes parts for <Link href={`/orders/${encodeURIComponent(order.parent.code)}`} className="font-medium underline underline-offset-3">{order.parent.code}</Link></span>
          <span aria-hidden>·</span>
        </>
      )}
      <span data-testid="order-location">Location: {order.location}</span>
      <span aria-hidden>·</span>
      {order.customerOrder && (
        <>
          <span data-testid="customer-order">
            Item {order.customerOrder.item} of {order.customerOrder.items} in{' '}
            <Link href={`/orders/${encodeURIComponent(order.customerOrder.code)}`} className="font-medium underline underline-offset-3">{order.customerOrder.code}</Link>
          </span>
          <span aria-hidden>·</span>
        </>
      )}
      {order.caseRef.trim() !== '' && (
        <>
          <span>Case {order.caseRef}</span>
          <span aria-hidden>·</span>
        </>
      )}
      <span>Qty {order.quantity}</span>
      <span aria-hidden>·</span>
      <span data-testid="product-revision">Product rev {order.productRevision}</span>
      <span aria-hidden>·</span>
      <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
        Due <time dateTime={order.dueDate}>{formatDate(order.dueDate)}</time>
        {due && <span className="ml-1.5 font-medium">{due === 'late' ? 'Late' : 'At risk'}</span>}
      </span>
      {order.deviceIds.length > 0 && (
        <>
          <span aria-hidden>·</span>
          <span data-testid="device-ids">
            {order.lot && <>Lot <span className="font-mono text-[0.8125rem]">{order.lot}</span></>}
            {order.lot && order.serials.length > 0 && ' · '}
            {order.serials.length > 0 && <>{order.serials.length === 1 ? 'Serial ' : 'Serials '}<span className="font-mono text-[0.8125rem]">{order.serials.join(', ')}</span></>}
          </span>
        </>
      )}
      {order.expiresOn ? (
        <>
          <span aria-hidden>·</span>
          <span data-testid="device-expiry">Expires <ExpiryText expiresOn={order.expiresOn} expired={order.expired} /></span>
        </>
      ) : order.shelfLife && order.status === 'ACTIVE' && (
        <>
          <span aria-hidden>·</span>
          <span data-testid="device-expiry">Expires {periodText(order.shelfLife.amount, order.shelfLife.unit)} after finishing</span>
        </>
      )}
      {order.priority === 'URGENT' && (
        <Badge variant="outline" className="border-foreground/25 font-semibold"><ArrowUp aria-hidden />Urgent</Badge>
      )}
      {order.reworkCount > 0 && (
        <Badge variant="outline" className="text-muted-foreground"><RotateCcw aria-hidden />Rework ×{order.reworkCount}</Badge>
      )}
      <StatusBadge status={order.status} />
      {order.shortages.length > 0 && <MaterialShortBadge />}
    </span>
  );
}

/** Same rules as the board card, plus Cancel while the order is active. */
function Actions({ order }: { order: OrderCard }) {
  const step = order.operation;
  if (order.status !== 'ACTIVE' || !step) return null;
  const db = getDb();
  // Recipe and rework targets come from the order's own copied route.
  const steps = order.route;
  const recipeIds = new Set(step.recipe.map((r) => r.resourceId));
  const freeLots = getFreeLots(db);
  const resources = listResources(db, { includeArchived: true })
    .filter((r) => recipeIds.has(r.id))
    .map(({ id, name, unit, kind }) => ({ id, name, unit, kind, lots: freeLots.get(id) }));
  const column = getBoard(db, new Date()).find((c) => c.step.id === step.stationId);
  const inProgressCount = column?.inProgress.length ?? 0;
  // ADR-47: a sub-order goes with its order while that is active; the server refuses cancelling it alone.
  const cancel = order.parent?.status === 'ACTIVE' ? null : <CancelOrderButton order={order} />;
  // ADR-43: held for the customer's approval; the panel on the page records their answer.
  if (order.stage === 'APPROVAL') return cancel;
  return (
    <>
      {order.stage === 'WAITING' ? (
        <StartButton order={order} step={step} resources={resources} labour={getLabourOptions(db)} machines={getMachineOptions(db)}
          atCapacity={column?.atCapacity ?? false} inProgressCount={inProgressCount} />
      ) : step.isInspection ? (
        <>
          <CompleteDialog order={order} step={step} steps={steps} resources={resources} />
          <CompleteDialog order={order} step={step} steps={steps} resources={resources} mode="fail" />
        </>
      ) : (
        <CompleteDialog order={order} step={step} steps={steps} resources={resources} />
      )}
      {cancel}
    </>
  );
}

/** Each operation's instructions, as copied from the product's SOP when the order was created. */
function Instructions({ steps }: { steps: StepInfo[] }) {
  return (
    <ol aria-label="Instructions" className="grid rounded-lg border border-border bg-card">
      {steps.map((s) => (
        <li key={s.id} className="grid gap-0.5 border-b border-border px-3 py-2.5 last:border-0">
          <span className="font-medium">
            <span className="tabular-nums text-muted-foreground">{s.sequence}.</span> {s.name}
          </span>
          <span className="text-muted-foreground">{s.instructions.trim() || 'No instructions.'}</span>
        </li>
      ))}
    </ol>
  );
}

function variance(planned: number, actual: number, unit: string): { text: string; tone: 'over' | 'none' } {
  const d = roundQty(actual - planned);
  if (d === 0) return { text: `0 ${unit}`, tone: 'none' };
  return { text: `${d > 0 ? '+' : '−'}${formatQty(Math.abs(d), unit)}`, tone: d > 0 ? 'over' : 'none' };
}

const th = 'px-3 py-2 font-normal';

function Consumption({ visits }: { visits: Visit[] }) {
  const multi = new Set(visits.filter((v) => v.visit > 1).map((v) => v.key));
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
      {/* Focusable so keyboard users can scroll it sideways on a phone. */}
      <div role="region" aria-label="Consumption table" tabIndex={0}
        className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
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
                  {multi.has(v.key) && <span className="font-normal text-muted-foreground"> · visit {v.visit}</span>}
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

      {/* Focusable so keyboard users can scroll it sideways on a phone. */}
      <div role="region" aria-label="Totals per resource table" tabIndex={0}
        className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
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

/** Backward trace: which lot of each material went into this order (ADR-26). */
function Lots({ lots }: { lots: LotUse[] }) {
  return (
    <div role="region" aria-label="Material lots table" tabIndex={0}
      className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <table aria-label="Material lots" className="w-full min-w-[32rem] text-sm">
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={cn(th, 'text-left')}>Material</th>
            <th scope="col" className={cn(th, 'text-left')}>Lot</th>
            <th scope="col" className={cn(th, 'text-right')}>Used</th>
          </tr>
        </thead>
        <tbody>
          {lots.map((l) => (
            <tr key={`${l.resourceId}|${l.lot}`} className="border-b border-border last:border-0">
              <th scope="row" className="px-3 py-2 text-left font-normal">{l.resourceName}</th>
              <td className="px-3 py-2"><LotLink lot={l.lot} held={l.onHold} /></td>
              <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.quantity, l.unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Timeline({ events }: { events: OrderEvent[] }) {
  const rows = historyRows(events);
  return (
    <ol aria-label="Timeline" className="grid rounded-lg border border-border bg-card">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border px-3 py-2.5 last:border-0">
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
  );
}
