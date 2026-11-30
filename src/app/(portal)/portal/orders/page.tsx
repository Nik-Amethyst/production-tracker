import Link from 'next/link';
import { RotateCcw } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { listOrders, type OrderFilter } from '@/modules/production';
import { listStations } from '@/modules/catalog';
import { requireCustomer } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { ExpiryText } from '@/components/expiry-text';
import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Orders' };

const th = 'px-3 py-2 text-left font-normal';
const STATUSES = ['ACTIVE', 'COMPLETED', 'CANCELLED'] as const;
const STATUS_LABEL = { ACTIVE: 'Active', COMPLETED: 'Completed', CANCELLED: 'Cancelled' } as const;
const field = 'h-8 rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The first app's orders list for one customer (ADR-40): their orders only, with the same filters. */
export default async function PortalOrdersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireCustomer();
  const sp = await searchParams;
  const db = getDb();
  const stepList = listStations(db, { includeArchived: true });
  const q = one(sp.q)?.trim() || undefined;
  const status = STATUSES.find((s) => s === one(sp.status));
  const step = stepList.find((s) => s.code === one(sp.step));
  const late = one(sp.late) === '1';
  const atRisk = one(sp.atRisk) === '1';
  const filter: OrderFilter = { q, status, stepId: step?.id, late: late || undefined, atRisk: atRisk || undefined };
  const orders = listOrders(db, filter, new Date()).filter((o) => o.customer?.id === user.customerId);
  const filtered = Object.values(filter).some((v) => v !== undefined);

  return (
    <>
      <PageHeader title="Orders" description="All your orders, newest first." />
      <form method="get" action="/portal/orders" role="search" aria-label="Filter orders" className="mb-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Search
          <input type="search" name="q" defaultValue={q ?? ''} placeholder="Code, product, case, serial or lot" className={cn(field, 'w-72 max-w-full')} />
        </label>
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Status
          <select name="status" defaultValue={status ?? ''} className={field}>
            <option value="">Any</option>
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Step
          <select name="step" defaultValue={step?.code ?? ''} className={field}>
            <option value="">Any</option>
            {stepList.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </label>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="late" value="1" defaultChecked={late} className="size-4 accent-primary" />
          Late only
        </label>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="atRisk" value="1" defaultChecked={atRisk} className="size-4 accent-primary" />
          At risk only
        </label>
        <button type="submit" className="h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/30">
          Apply
        </button>
        <Link href="/portal/orders" className="flex h-8 items-center rounded-sm px-1 text-sm text-muted-foreground underline-offset-3 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
          Clear
        </Link>
      </form>
      <p aria-live="polite" className="mb-2 text-[0.8125rem] text-muted-foreground tabular-nums">
        {orders.length} {orders.length === 1 ? 'order' : 'orders'}
      </p>
      {orders.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-muted-foreground">
          {filtered
            ? <>No orders match these filters — <Link href="/portal/orders" className="underline underline-offset-3">clear filters</Link></>
            : <>No orders yet. <Link href="/portal/orders/new" className="font-medium text-primary underline-offset-3 hover:underline">Place your first order</Link>.</>}
        </div>
      ) : (
        <div role="region" aria-label="Orders table" tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <table aria-label="Orders" className="w-full min-w-[56rem] text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>Order</th>
                <th scope="col" className={th}>Product</th>
                <th scope="col" className={th}>Case</th>
                <th scope="col" className={th}>Step</th>
                <th scope="col" className={th}>Stage</th>
                <th scope="col" className={th}>Needed by</th>
                <th scope="col" className={th}>Serial / lot</th>
                <th scope="col" className={th}>Expires</th>
                <th scope="col" className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const due = o.status === 'ACTIVE' ? (o.late ? 'late' : o.atRisk ? 'risk' : null) : null;
                return (
                  <tr key={o.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2.5">
                      <Link href={`/portal/orders/${encodeURIComponent(o.code)}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                        {o.code}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">{o.product} <span className="text-muted-foreground">× {o.quantity}</span></td>
                    <td className="px-3 py-2.5">{o.caseRef.trim() || <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-2.5">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {o.stepName ?? <span className="text-muted-foreground">—</span>}
                        {o.reworkCount > 0 && <Badge variant="outline" className="text-muted-foreground"><RotateCcw aria-hidden />Rework ×{o.reworkCount}</Badge>}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{o.stage === 'IN_PROGRESS' ? 'In progress' : o.stage === 'WAITING' ? 'Waiting' : '—'}</td>
                    <td className={cn('px-3 py-2.5 tabular-nums', due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
                      <time dateTime={o.dueDate}>{formatDate(o.dueDate)}</time>
                      {due && <span className="ml-1.5 font-medium">{due === 'late' ? 'Late' : 'At risk'}</span>}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[0.8125rem]">{o.deviceIds.join(', ') || <span className="font-sans text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-2.5 tabular-nums">{o.expiresOn ? <ExpiryText expiresOn={o.expiresOn} expired={o.expired} /> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={o.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
