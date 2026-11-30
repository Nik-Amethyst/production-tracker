import Link from 'next/link';
import { CircleAlert, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { getDb } from '@/shared/db/client';
import { getBoard, listOrders } from '@/modules/production';
import { recentActivity } from '@/modules/traceability';
import { activityRows } from '@/lib/order-history';
import { requireCustomer } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { KpiTile } from '@/components/kpi-tile';
import { WipChart, type WipRow } from '@/components/wip-chart';
import { formatDateTime, formatDayMonth } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Dashboard' };

const ACTIVITY_ROWS = 10;

/**
 * The customer's dashboard (ADR-40): the first app's dashboard for one organisation's orders —
 * key figures, their orders at each step, what needs attention and recent activity. Staff names,
 * station limits and stock are not shown (ADR-38).
 */
export default async function PortalDashboardPage() {
  const user = await requireCustomer();
  const db = getDb();
  const now = new Date();
  const mine = listOrders(db, {}, now).filter((o) => o.customer?.id === user.customerId);
  const active = mine.filter((o) => o.status === 'ACTIVE');
  const codes = new Set(mine.map((o) => o.code));

  // Every step, with only this customer's orders; no station limit (that is the factory's business).
  const wip: WipRow[] = getBoard(db, now).map((c) => ({
    stepId: c.step.id, stepName: c.step.name, capacity: null, isBottleneck: false,
    waiting: active.filter((o) => o.stepId === c.step.id && o.stage === 'WAITING').length,
    inProgress: active.filter((o) => o.stepId === c.step.id && o.stage === 'IN_PROGRESS').length,
  }));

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
  const events = recentActivity(db, 2000).filter((e) => codes.has(e.orderCode));
  const activity = activityRows(events, ACTIVITY_ROWS, { omitWorker: true })
    .map((r) => (r.text === 'Created while short of material' ? { ...r, text: 'Created' } : r));

  return (
    <>
      <PageHeader title="Dashboard" description="Where your orders stand right now." />

      <ul aria-label="Key figures" className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <li><KpiTile label="Active" value={active.length} hint="In production" href="/portal/orders?status=ACTIVE" /></li>
        <li><KpiTile label="Completed" value={mine.filter((o) => o.status === 'COMPLETED').length} hint="Finished" href="/portal/orders?status=COMPLETED" /></li>
        <li><KpiTile label="Late" value={active.filter((o) => o.late).length} hint="Past the needed-by date" href="/portal/orders?late=1" tone="late" /></li>
        <li><KpiTile label="At risk" value={active.filter((o) => o.atRisk).length} hint="May finish after it is needed" href="/portal/orders?atRisk=1" tone="risk" /></li>
      </ul>

      <div className="grid gap-4 lg:grid-cols-5">
        <Panel id="wip" title="Your orders by step" className="lg:col-span-3" description="Your active orders at each step, waiting or in progress.">
          {active.length === 0 ? (
            <p className="text-muted-foreground">
              No orders in production. <Link href="/portal/orders/new" className="font-medium text-primary underline-offset-3 hover:underline">Place an order</Link>.
            </p>
          ) : <WipChart rows={wip} showCapacity={false} />}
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
