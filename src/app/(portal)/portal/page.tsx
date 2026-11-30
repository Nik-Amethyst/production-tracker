import Link from 'next/link';
import { ChevronRight, Plus } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { getBoard, listOrders, type OrderCard } from '@/modules/production';
import { requireCustomer } from '@/lib/session';
import { formatDate } from '@/shared/format';
import { StatusBadge } from '@/components/status-badge';
import { Section } from '@/components/work/section';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const metadata = { title: 'My orders' };

/**
 * A customer's overview (ADR-38): the status of all their orders and which step each active one is
 * at — the brief's "overview" and "orders at each step", for one organisation.
 */
export default async function PortalHomePage() {
  const user = await requireCustomer();
  const db = getDb();
  const now = new Date();
  // Only this customer's orders, ever.
  const mine = listOrders(db, {}, now).filter((o) => o.customer?.id === user.customerId);
  const active = mine.filter((o) => o.status === 'ACTIVE');
  const steps = getBoard(db, now).map((c) => ({
    step: c.step,
    orders: active.filter((o) => o.stepId === c.step.id),
  }));

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">My orders</h1>
        <Link href="/portal/orders/new" className={cn(buttonVariants(), 'min-h-11')}>
          <Plus aria-hidden />New order
        </Link>
      </div>

      <ul aria-label="Order status" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Count label="In production" value={active.length} />
        <Count label="Being worked on" value={active.filter((o) => o.stage === 'IN_PROGRESS').length} />
        <Count label="Late" value={active.filter((o) => o.late).length} tone="late" />
        <Count label="Completed" value={mine.filter((o) => o.status === 'COMPLETED').length} />
      </ul>

      <Section id="at-step" title="At each step" note="Where your orders in production are now.">
        <ol aria-label="Steps" className="grid divide-y divide-border">
          {steps.map(({ step, orders }) => (
            <li key={step.id} className="grid gap-1.5 py-2.5 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4">
              <span className="flex items-baseline justify-between gap-2 font-medium sm:block">
                {step.name}
                <span className="text-[0.8125rem] font-normal tabular-nums text-muted-foreground sm:block">
                  {orders.length} {orders.length === 1 ? 'order' : 'orders'}
                </span>
              </span>
              {orders.length > 0 && (
                <ul aria-label={`Your orders at ${step.name}`} className="flex flex-wrap gap-1.5">
                  {orders.map((o) => (
                    <li key={o.id}>
                      <Link href={`/portal/orders/${encodeURIComponent(o.code)}`}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-[0.8125rem] outline-none hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/30">
                        <span className="font-medium tabular-nums">{o.code}</span>{' '}
                        <span className="text-muted-foreground">{o.stage === 'IN_PROGRESS' ? 'in progress' : 'waiting'}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </Section>

      <section aria-labelledby="all-h" className="grid gap-3">
        <h2 id="all-h" className="text-base font-semibold">All orders</h2>
        {mine.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-muted-foreground">
            No orders yet. <Link href="/portal/orders/new" className="font-medium text-primary underline-offset-3 hover:underline">Place your first order</Link>.
          </p>
        ) : (
          <ul aria-label="All orders" className="grid gap-2">
            {mine.map((o) => <Row key={o.id} order={o} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: 'late' }) {
  const alert = value > 0 && tone === 'late';
  return (
    <li className={cn('grid gap-0.5 rounded-lg border border-border bg-card px-3 py-2.5', alert && 'border-l-2 border-l-late')}>
      <span className="text-[0.8125rem] text-muted-foreground">{label}</span>
      <span className={cn('text-2xl font-semibold tabular-nums', alert && 'text-late')}>{value}</span>
    </li>
  );
}

function Row({ order: o }: { order: OrderCard }) {
  const late = o.status === 'ACTIVE' && o.late;
  return (
    <li>
      <Link href={`/portal/orders/${encodeURIComponent(o.code)}`}
        className={cn(
          'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-card px-3 py-3 outline-none hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/30',
          late && 'border-l-2 border-l-late',
        )}>
        <span className="grid min-w-0 gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold tabular-nums">{o.code}</span>
            <StatusBadge status={o.status} />
          </span>
          <span className="truncate">{o.product} <span className="text-muted-foreground">× {o.quantity}</span>
            {o.caseRef.trim() && <span className="text-muted-foreground"> · Case {o.caseRef}</span>}</span>
          {o.status === 'ACTIVE' && o.stepName && (
            <span className="text-[0.8125rem]">{o.stage === 'IN_PROGRESS' ? 'In progress at' : 'Waiting for'} {o.stepName}</span>
          )}
          {o.deviceIds.length > 0 && (
            <span className="truncate font-mono text-[0.8125rem]">{o.deviceIds.join(', ')}</span>
          )}
          <span className={cn('text-[0.8125rem] tabular-nums text-muted-foreground', late && 'text-late')}>
            Due <time dateTime={o.dueDate}>{formatDate(o.dueDate)}</time>{late && <span className="font-medium"> · Late</span>}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
      </Link>
    </li>
  );
}
