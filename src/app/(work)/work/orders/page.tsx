import Link from 'next/link';
import { ArrowUp, ChevronRight, Search } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { listOrders, type OrderCard, type OrderFilter } from '@/modules/production';
import { formatDate } from '@/shared/format';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Orders' };

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The status tabs; "Late" and "At risk" come from the Overview's counts. */
const VIEWS = [
  { key: 'ACTIVE', label: 'Active', filter: { status: 'ACTIVE' } },
  { key: 'late', label: 'Late', filter: { late: true } },
  { key: 'atRisk', label: 'At risk', filter: { status: 'ACTIVE', atRisk: true } },
  { key: 'COMPLETED', label: 'Completed', filter: { status: 'COMPLETED' } },
  { key: 'CANCELLED', label: 'Cancelled', filter: { status: 'CANCELLED' } },
  { key: 'all', label: 'All', filter: {} },
] as const satisfies readonly { key: string; label: string; filter: OrderFilter }[];

function viewOf(sp: Params): (typeof VIEWS)[number] {
  if (one(sp.late) === '1') return VIEWS[1];
  if (one(sp.atRisk) === '1') return VIEWS[2];
  const status = one(sp.status);
  return VIEWS.find((v) => v.key === status) ?? (status === 'all' ? VIEWS[5] : VIEWS[0]);
}

const hrefOf = (key: string, q: string | undefined) => {
  const p = new URLSearchParams(key === 'late' ? { late: '1' } : key === 'atRisk' ? { atRisk: '1' } : { status: key });
  if (q) p.set('q', q);
  return `/work/orders?${p}`;
};

/** The status of all orders, searchable: the brief's overview, one order per row. */
export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const q = one(sp.q)?.trim() || undefined;
  const view = viewOf(sp);
  // A search also finds sub-orders (ADR-47), so an operator can look one up by its code.
  const orders = listOrders(getDb(), { ...view.filter, q, subOrders: q ? true : undefined }, new Date());
  const hidden = view.key === 'late' ? { late: '1' } : view.key === 'atRisk' ? { atRisk: '1' } : { status: view.key };

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">Orders</h1>

      <form method="get" action="/work/orders" role="search" aria-label="Search orders" className="flex gap-2">
        {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" name="q" defaultValue={q ?? ''} placeholder="Order, product, customer, serial or lot"
            className="h-11 w-full rounded-md border border-input bg-card pr-3 pl-9 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30" />
        </label>
        <button type="submit" className="h-11 rounded-md bg-foreground px-4 font-medium text-background outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
          Search
        </button>
      </form>

      <nav aria-label="Order status" className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        <ul className="flex gap-1.5 pb-1">
          {VIEWS.map((v) => (
            <li key={v.key} className="shrink-0">
              <Link href={hrefOf(v.key, q)} aria-current={v.key === view.key ? 'page' : undefined}
                className={cn(
                  'flex min-h-10 items-center rounded-full border px-3.5 text-[0.8125rem] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
                  v.key === view.key ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:border-foreground/30',
                )}>
                {v.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <p className="text-[0.8125rem] text-muted-foreground" aria-live="polite">
        {orders.length} {orders.length === 1 ? 'order' : 'orders'}{q && <> matching “{q}”</>}
      </p>

      {orders.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-muted-foreground">No orders here.</p>
      ) : (
        <ul aria-label="Orders" className="grid gap-2">
          {orders.map((o) => <Row key={o.id} order={o} />)}
        </ul>
      )}
    </div>
  );
}

function Row({ order: o }: { order: OrderCard }) {
  const due = o.status === 'ACTIVE' ? (o.late ? 'late' : o.atRisk ? 'risk' : null) : null;
  const where = o.status === 'ACTIVE' && o.stepName
    ? o.stage === 'APPROVAL' ? `Waiting for customer approval of ${o.stepName}` : `${o.stage === 'IN_PROGRESS' ? 'In progress at' : 'Waiting for'} ${o.stepName}${o.labour ? ` — ${o.labour.name}` : ''}`
    : null;
  return (
    <li>
      <Link href={`/work/orders/${encodeURIComponent(o.code)}`}
        className={cn(
          'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-card px-3 py-3 outline-none hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/30',
          due === 'late' && 'border-l-2 border-l-late', due === 'risk' && 'border-l-2 border-l-risk',
        )}>
        <span className="grid min-w-0 gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold tabular-nums">{o.code}</span>
            <StatusBadge status={o.status} />
            {o.priority === 'URGENT' && <Badge variant="outline" className="border-foreground/25 font-semibold"><ArrowUp aria-hidden />Urgent</Badge>}
          </span>
          <span className="truncate">{o.product} <span className="text-muted-foreground">× {o.quantity}</span></span>
          {o.customer && <span className="truncate text-[0.8125rem] text-muted-foreground">{o.customer.name}</span>}
          {where && <span className="text-[0.8125rem]">{where}</span>}
          <span className={cn('text-[0.8125rem] tabular-nums text-muted-foreground', due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
            Due <time dateTime={o.dueDate}>{formatDate(o.dueDate)}</time>
            {due && <span className="font-medium"> · {due === 'late' ? 'Late' : 'At risk'}</span>}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
      </Link>
    </li>
  );
}
