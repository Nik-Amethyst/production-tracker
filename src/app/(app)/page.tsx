import Link from 'next/link';
import { Ban, CircleAlert, Clock, PackageMinus, PackageX } from 'lucide-react';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/page-header';
import { KpiTile } from '@/components/kpi-tile';
import { WipChart } from '@/components/wip-chart';
import { ConsumptionChart } from '@/components/consumption-chart';
import { getDb } from '@/shared/db/client';
import { getKpis, getWip, listOrders, stepsText, type OrderCard } from '@/modules/production';
import { getConsumptionByDay, getLowStock, listLots, listResources } from '@/modules/inventory';
import { lotHref } from '@/components/lot-link';
import { consumptionSeries } from '@/lib/consumption-series';
import { recentActivity } from '@/modules/traceability';
import { activityRows } from '@/lib/order-history';
import { formatDateTime, formatDayMonth, formatQty } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Dashboard' };

const ACTIVITY_ROWS = 10;
const CONSUMPTION_DAYS = 14;
const byDue = (a: OrderCard, b: OrderCard) => a.dueDate.localeCompare(b.dueDate) || a.code.localeCompare(b.code);

type Attention = { key: string; href: string; text: string; icon: ReactNode };

export default function DashboardPage() {
  const db = getDb();
  const now = new Date();
  const kpis = getKpis(db, now);
  const wip = getWip(db);
  const late = listOrders(db, { late: true }, now).sort(byDue);
  const atRisk = listOrders(db, {}, now).filter((o) => o.atRisk && !o.late).sort(byDue);
  const short = listOrders(db, { status: 'ACTIVE', short: true }, now).sort(byDue);
  const lowStock = getLowStock(db);
  const activeCodes = new Set(listOrders(db, { status: 'ACTIVE' }, now).map((o) => o.code));
  const held = listLots(db).filter((l) => l.onHold);
  const consumption = getConsumptionByDay(db, CONSUMPTION_DAYS, now);
  // Archived materials stay on the chart while they have consumption in the window.
  const materials = listResources(db, { includeArchived: true }).filter((r) => r.kind === 'MATERIAL')
    .map((r) => ({ resource: r, series: consumptionSeries(consumption, r.id, now, CONSUMPTION_DAYS) }))
    .filter((m) => m.resource.active || m.series.total > 0);
  // A merged failed-inspection row swallows its rework event, so read a few extra.
  const activity = activityRows(recentActivity(db, ACTIVITY_ROWS * 2), ACTIVITY_ROWS);

  const attention: Attention[] = [
    ...held.map((l) => {
      const n = l.orderCodes.filter((c) => activeCodes.has(c)).length;
      return {
        key: `hold-${l.resourceId}-${l.lot}`, href: lotHref(l.lot),
        text: `${l.resourceName} lot ${l.lot} on hold${n ? `: used by ${n} active ${n === 1 ? 'order' : 'orders'}` : ''}`,
        icon: <Ban aria-hidden className="size-4 text-late" />,
      };
    }),
    ...late.map((o) => ({
      key: `late-${o.id}`, href: `/orders/${o.code}`,
      text: `${o.code} late (due ${formatDayMonth(o.dueDate)})`,
      icon: <CircleAlert aria-hidden className="size-4 text-late" />,
    })),
    ...atRisk.map((o) => ({
      key: `risk-${o.id}`, href: `/orders/${o.code}`,
      text: `${o.code} at risk (due ${formatDayMonth(o.dueDate)})`,
      icon: <Clock aria-hidden className="size-4 text-risk" />,
    })),
    ...short.map((o) => ({
      key: `short-${o.id}`, href: `/orders/${o.code}`,
      text: `${o.code} material out of stock (${o.shortages.map((x) => (x.steps.length ? `${x.name} for ${stepsText(x.steps)}` : x.name)).join(', ')})`,
      icon: <PackageX aria-hidden className="size-4 text-risk" />,
    })),
    ...lowStock.map((r) => ({
      key: `stock-${r.id}`, href: `/resources/${r.code}`,
      text: `${r.name} low: ${formatQty(Math.max(0, r.available), r.unit)} available (min ${formatQty(r.lowStockThreshold ?? 0, r.unit)})`,
      icon: <PackageMinus aria-hidden className="size-4 text-risk" />,
    })),
  ];

  return (
    <>
      <PageHeader title="Dashboard" description="Where the line stands right now, and what needs attention." />

      <ul aria-label="Key figures" className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <li><KpiTile label="Active" value={kpis.active} hint="Orders on the line" href="/orders?status=ACTIVE" /></li>
        <li><KpiTile label="Completed" value={kpis.completed} hint="Finished and shipped" href="/orders?status=COMPLETED" /></li>
        <li><KpiTile label="Late" value={kpis.late} hint="Past their due date" href="/orders?late=1" tone="late" /></li>
        <li><KpiTile label="At risk" value={kpis.atRisk} hint="Due before they can finish" href="/orders?status=ACTIVE&atRisk=1" tone="risk" /></li>
        <li><KpiTile label="Low stock" value={lowStock.length} hint="Materials below minimum" href="/resources" tone="risk" /></li>
      </ul>

      <div className="grid gap-4 lg:grid-cols-5">
        <Panel id="wip" title="Work in progress by step" className="lg:col-span-3"
          description="Active orders at each step against its capacity.">
          <WipChart rows={wip} />
        </Panel>

        <Panel id="attention" title="Needs attention" className="lg:col-span-2">
          {attention.length === 0 ? (
            <p className="text-muted-foreground">Nothing needs attention</p>
          ) : (
            <ul aria-label="Needs attention" className="-mx-1 grid">
              {attention.map((a) => (
                <li key={a.key}>
                  <Link
                    href={a.href}
                    className="flex items-center gap-2.5 rounded-md px-1 py-1.5 tabular-nums outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30"
                  >
                    {a.icon}
                    <span>{a.text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel id="consumption" title="Consumption last 14 days" className="lg:col-span-5"
          description="Materials used per day, from production consumption.">
          <ul aria-label="Material consumption" className="grid gap-x-6 gap-y-5 md:grid-cols-3">
            {materials.map(({ resource: r, series }) => (
              <li key={r.id}>
                <h3 className="text-sm font-medium">{r.name} <span className="font-normal text-muted-foreground">({r.unit})</span></h3>
                <p className="mb-1 text-[0.8125rem] text-muted-foreground tabular-nums">
                  <span className="font-semibold text-foreground">{formatQty(series.total, r.unit)}</span> in 14 days
                </p>
                <ConsumptionChart name={r.name} unit={r.unit} points={series.points} variant="line" />
              </li>
            ))}
          </ul>
        </Panel>

        <Panel id="activity" title="Recent activity" className="lg:col-span-5">
          {activity.length === 0 ? (
            <p className="text-muted-foreground">No activity yet</p>
          ) : (
            <ol aria-label="Recent activity" className="-mx-4 grid">
              {activity.map((r) => (
                <li key={r.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border px-4 py-2.5 last:border-0">
                  <span className="min-w-0">
                    <Link href={`/orders/${r.orderCode}`}
                      className="rounded-sm font-medium tabular-nums underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                      {r.orderCode}
                    </Link>
                    <span className="text-muted-foreground"> · </span>
                    {r.text}
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
                    {r.actor} · <time dateTime={r.at}>{formatDateTime(r.at)}</time>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </>
  );
}

function Panel({
  id, title, description, className, children,
}: { id: string; title: string; description?: string; className?: string; children: ReactNode }) {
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
