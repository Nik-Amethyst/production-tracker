import Link from 'next/link';
import { CircleAlert, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { getDb } from '@/shared/db/client';
import { getBoard, listOrders } from '@/modules/production';
import { caseLabel, portalOrders, itemsText, type PortalOrder } from '@/lib/portal-orders';
import { healthRank } from '@/lib/order-health';
import { HealthBadge } from '@/components/portal/health-badge';
import { StepPips, whereText } from '@/components/portal/item-progress';
import { recentActivity } from '@/modules/traceability';
import { activityRows } from '@/lib/order-history';
import { requireCustomer } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { KpiTile } from '@/components/kpi-tile';
import { WipChart, type WipRow } from '@/components/wip-chart';
import { formatDate, formatDateTime, formatDayMonth } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Dashboard' };

const ACTIVITY_ROWS = 10;

/**
 * The customer's dashboard (ADR-40, ADR-42): key figures, then each active order as a card that
 * answers "is it on time, and where is it?", their orders at each step, what needs attention and
 * recent activity. Staff names, station limits and stock are not shown (ADR-38).
 */
export default async function PortalDashboardPage() {
  const user = await requireCustomer();
  const db = getDb();
  const now = new Date();
  const mine = listOrders(db, {}, now).filter((o) => o.customer?.id === user.customerId);
  const active = mine.filter((o) => o.status === 'ACTIVE');
  const byCode = new Map(mine.map((o) => [o.code, o]));
  const toApprove = active.filter((o) => o.stage === 'APPROVAL').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const open = portalOrders(db, user.customerId, now, { status: 'ACTIVE' })
    .sort((a, b) => healthRank(a.health) - healthRank(b.health) || a.dueDate.localeCompare(b.dueDate));

  // The steps holding this customer's orders; no station limit (that is the factory's business).
  // Every step, empty ones too, is on the Production board.
  const wip: WipRow[] = getBoard(db, now).map((c) => ({
    stepId: c.step.id, stepName: c.step.name, capacity: null, isBottleneck: false,
    waiting: active.filter((o) => o.stepId === c.step.id && o.stage === 'WAITING').length,
    inProgress: active.filter((o) => o.stepId === c.step.id && o.stage === 'IN_PROGRESS').length,
    // Held for their approval (ADR-43): named under the step, as on the staff dashboard.
    awaitingApproval: active.filter((o) => o.stepId === c.step.id && o.stage === 'APPROVAL').length,
  })).filter((r) => r.waiting + r.inProgress + r.awaitingApproval > 0);

  const byDue = (a: { dueDate: string }, b: { dueDate: string }) => a.dueDate.localeCompare(b.dueDate);
  const attention = [
    ...active.filter((o) => o.late).sort(byDue).map((o) => ({
      key: `late-${o.id}`, code: o.code, text: `${o.code} late (needed by ${formatDayMonth(o.dueDate)})`,
      icon: <CircleAlert aria-hidden className="size-4 text-late" />,
    })),
    ...active.filter((o) => o.atRisk && !o.late).sort(byDue).map((o) => ({
      key: `risk-${o.id}`, code: o.code, text: `${o.code} at risk (needed by ${formatDayMonth(o.dueDate)})`,
      icon: <Clock aria-hidden className="size-4 text-risk" />,
    })),
  ];

  // The recent events of this customer's orders only, without who did them.
  const events = recentActivity(db, 2000).filter((e) => byCode.has(e.orderCode));
  const activity = activityRows(events, ACTIVITY_ROWS, { omitWorker: true })
    .map((r) => (r.text === 'Created while short of material' ? { ...r, text: 'Created' } : r));

  return (
    <>
      <PageHeader title="Dashboard" description="Where your orders stand right now." />

      {/* ADR-43: the one thing only the customer can do comes before everything else. */}
      {toApprove.length > 0 && (
        <section aria-labelledby="approve-title" className="mb-6 grid gap-2 rounded-lg border-2 border-primary/50 bg-card p-4">
          <h2 id="approve-title" className="text-base font-semibold">
            Needs your approval <span className="tabular-nums text-muted-foreground">({toApprove.length})</span>
          </h2>
          <p className="text-[0.8125rem] text-muted-foreground">Manufacturing waits until you approve, or ask for changes.</p>
          <ul aria-label="Needs your approval" className="-mx-1 grid">
            {toApprove.map((o) => (
              <li key={o.id}>
                <Link href={`/portal/orders/${encodeURIComponent(o.code)}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-md px-1 py-1.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30">
                  <span>
                    <span className="font-medium">{o.stepName} for {o.product} × {o.quantity}</span>
                    <span className="text-muted-foreground"> · {o.caseRef.trim() ? caseLabel(o.caseRef) : o.code}</span>
                  </span>
                  <span className="text-[0.8125rem] font-medium text-primary">Review and approve</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul aria-label="Key figures" className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <li><KpiTile label="Active" value={active.length} hint="In production" href="/portal/orders?status=ACTIVE" /></li>
        <li><KpiTile label="Completed" value={mine.filter((o) => o.status === 'COMPLETED').length} hint="Finished" href="/portal/orders?status=COMPLETED" /></li>
        <li><KpiTile label="Late" value={active.filter((o) => o.late).length} hint="Past the needed-by date" href="/portal/orders?late=1" tone="late" /></li>
        <li><KpiTile label="At risk" value={active.filter((o) => o.atRisk).length} hint="May finish after it is needed" href="/portal/orders?atRisk=1" tone="risk" /></li>
      </ul>

      <section aria-labelledby="open-title" className="mb-6">
        <h2 id="open-title" className="mb-3 text-base font-semibold">Your active orders</h2>
        {open.length === 0 ? (
          <p className="rounded-lg border border-border bg-card p-4 text-muted-foreground">
            No orders in production. <Link href="/portal/orders/new" className="font-medium text-primary underline-offset-3 hover:underline">Place an order</Link>.
          </p>
        ) : (
          <ul aria-label="Your active orders" className="grid gap-3 md:grid-cols-2">
            {open.map((o) => <li key={o.code}><OrderTile order={o} /></li>)}
          </ul>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-5">
        <Panel id="wip" title="Your orders by step" className="lg:col-span-3"
          description="Your active orders at the steps they are at, waiting or in progress.">
          {wip.length === 0 ? (
            <p className="text-muted-foreground">None of your orders is at a step right now.</p>
          ) : <WipChart rows={wip} showCapacity={false} />}
          <Link href="/portal/board" className="mt-3 inline-block text-[0.8125rem] font-medium text-primary underline-offset-3 hover:underline">
            See every step on the production board
          </Link>
        </Panel>

        <Panel id="attention" title="Needs attention" className="lg:col-span-2">
          {attention.length === 0 ? (
            <p className="text-muted-foreground">Nothing needs attention</p>
          ) : (
            <ul aria-label="Needs attention" className="-mx-1 grid">
              {attention.map((a) => (
                <li key={a.key}>
                  <Link href={`/portal/orders/${encodeURIComponent(a.code)}`}
                    className="flex items-center gap-2.5 rounded-md px-1 py-1.5 tabular-nums outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30">
                    {a.icon}<span>{a.text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel id="activity" title="Recent activity" className="lg:col-span-5">
          {activity.length === 0 ? (
            <p className="text-muted-foreground">No activity yet</p>
          ) : (
            <ol aria-label="Recent activity" className="-mx-4 grid">
              {activity.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border px-4 py-2.5 last:border-0">
                  <span className="min-w-0">
                    <Link href={`/portal/orders/${encodeURIComponent(r.orderCode)}`}
                      className="rounded-sm font-medium tabular-nums underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                      {r.orderCode}
                    </Link>
                    <span className="text-muted-foreground"> · </span>{r.text}
                    {byCode.has(r.orderCode) && (
                      <span className="block text-[0.8125rem] text-muted-foreground">
                        {itemsText([byCode.get(r.orderCode)!])}{byCode.get(r.orderCode)!.caseRef.trim() && ` · ${caseLabel(byCode.get(r.orderCode)!.caseRef)}`}
                      </span>
                    )}
                  </span>
                  <time dateTime={r.at} className="text-[0.8125rem] text-muted-foreground tabular-nums">{formatDateTime(r.at)}</time>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </>
  );
}

/**
 * One active order: the case (or what was ordered) first, since that is how a clinic knows it,
 * then on-time status, needed-by date and where each item is.
 */
function OrderTile({ order: o }: { order: PortalOrder }) {
  const title = o.caseRef.trim() ? caseLabel(o.caseRef) : itemsText(o.items);
  return (
    <Link href={`/portal/orders/${encodeURIComponent(o.code)}`}
      className="grid h-full gap-3 rounded-lg border border-border bg-card p-4 outline-none hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/30">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate font-semibold">{title}</span>
          <span className="block text-[0.8125rem] text-muted-foreground tabular-nums">
            {o.code} · Needed by <time dateTime={o.dueDate}>{formatDate(o.dueDate)}</time>
          </span>
        </span>
        <HealthBadge health={o.health} className="shrink-0" />
      </span>
      <ul className="grid gap-2.5">
        {o.items.map((i) => (
          <li key={i.id} className="grid gap-1">
            <span className="text-sm">{i.product} <span className="text-muted-foreground">× {i.quantity}</span></span>
            <StepPips order={i} />
            <span className="text-[0.8125rem] text-muted-foreground">{whereText(i)}</span>
          </li>
        ))}
      </ul>
    </Link>
  );
}

function Panel({ id, title, description, className, children }: { id: string; title: string; description?: string; className?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className={cn('rounded-lg border border-border bg-card p-4', className)}>
      <header className="mb-3">
        <h2 id={`${id}-title`} className="text-base font-semibold">{title}</h2>
        {description && <p className="text-[0.8125rem] text-muted-foreground">{description}</p>}
      </header>
      {children}
    </section>
  );
}
