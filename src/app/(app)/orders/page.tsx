import Link from 'next/link';
import { ExpiryText } from '@/components/expiry-text';
import { ArrowUp, RotateCcw } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { MaterialShortBadge } from '@/components/material-short-badge';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listOrders, type OrderFilter } from '@/modules/production';
import { listStations } from '@/modules/catalog';
import { formatDate } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Orders' };

const th = 'px-3 py-2 text-left font-normal';

const STATUSES = ['ACTIVE', 'COMPLETED', 'CANCELLED'] as const;
const PRIORITIES = ['NORMAL', 'URGENT'] as const;
const STATUS_LABEL = { ACTIVE: 'Active', COMPLETED: 'Completed', CANCELLED: 'Cancelled' } as const;
const PRIORITY_LABEL = { NORMAL: 'Normal', URGENT: 'Urgent' } as const;

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const field = 'h-8 rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const db = getDb();
  // Orders sit at stations: filter by any station, archived ones included (history still points there).
  const stepList = listStations(db, { includeArchived: true });
  const q = one(sp.q)?.trim() || undefined;
  const status = STATUSES.find((s) => s === one(sp.status));
  const priority = PRIORITIES.find((p) => p === one(sp.priority));
  const step = stepList.find((s) => s.code === one(sp.step));
  const late = one(sp.late) === '1';
  const atRisk = one(sp.atRisk) === '1';
  const short = one(sp.short) === '1';
  const subs = one(sp.sub) === '1';
  const filter: OrderFilter = {
    q, status, priority, stepId: step?.id, late: late || undefined, atRisk: atRisk || undefined,
    short: short || undefined, subOrders: subs || undefined,
  };
  const orders = listOrders(db, filter, new Date());
  const filtered = Object.values(filter).some((v) => v !== undefined);
  return (
    <>
      <PageHeader title="Orders" description="All orders, newest first. Sub-orders (SUB-…), which make parts for an order, are shown when you ask." />
      <form method="get" action="/orders" role="search" aria-label="Filter orders" className="mb-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Search
          <input type="search" name="q" defaultValue={q ?? ''} placeholder="Code, product, case, customer, serial or lot" className={cn(field, 'w-72')} />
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
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Priority
          <select name="priority" defaultValue={priority ?? ''} className={field}>
            <option value="">Any</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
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
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="short" value="1" defaultChecked={short} className="size-4 accent-primary" />
          Material out of stock only
        </label>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="sub" value="1" defaultChecked={subs} className="size-4 accent-primary" />
          Show sub-orders
        </label>
        <button type="submit" className="h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/30">
          Apply
        </button>
        <Link href="/orders" className="flex h-8 items-center rounded-sm px-1 text-sm text-muted-foreground underline-offset-3 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
          Clear
        </Link>
      </form>
      <p aria-live="polite" className="mb-2 text-[0.8125rem] text-muted-foreground tabular-nums">
        {orders.length} {orders.length === 1 ? 'order' : 'orders'}
      </p>
      {orders.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-muted-foreground">
          No orders match these filters{filtered && <> — <Link href="/orders" className="underline underline-offset-3">clear filters</Link></>}
        </div>
      ) : (
      <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[78rem] text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={th}>Order</th>
              <th scope="col" className={th}>Product</th>
              <th scope="col" className={th}>Customer</th>
              <th scope="col" className={th}>Step</th>
              <th scope="col" className={th}>Stage</th>
              <th scope="col" className={th}>Location</th>
              <th scope="col" className={th}>Priority</th>
              <th scope="col" className={th}>Due date</th>
              <th scope="col" className={th}>Expires</th>
              <th scope="col" className={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const due = o.late ? 'late' : o.atRisk ? 'risk' : null;
              return (
                <tr key={o.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2.5">
                    <Link href={`/orders/${o.code}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                      {o.code}
                    </Link>
                    {o.parent && <span className="block text-[0.8125rem] text-muted-foreground">for {o.parent.code}</span>}
                  </td>
                  <td className="px-3 py-2.5">{o.product}</td>
                  <td className="px-3 py-2.5">{o.customer?.name ?? <span className="text-muted-foreground">–</span>}</td>
                  <td className="px-3 py-2.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {o.stepName ?? <span className="text-muted-foreground">—</span>}
                      {o.reworkCount > 0 && (
                        <Badge variant="outline" className="text-muted-foreground">
                          <RotateCcw aria-hidden />Rework ×{o.reworkCount}
                        </Badge>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {o.stage === 'IN_PROGRESS' ? 'In progress' : o.stage === 'WAITING' ? (o.waitingFor.length ? 'Waiting for parts' : 'Waiting') : o.stage === 'APPROVAL' ? 'Customer approval' : '—'}
                  </td>
                  <td className="px-3 py-2.5" data-testid="location">{o.location}</td>
                  <td className="px-3 py-2.5">
                    {o.priority === 'URGENT'
                      ? <span className="inline-flex items-center gap-1 font-medium"><ArrowUp aria-hidden className="size-3.5" />Urgent</span>
                      : <span className="text-muted-foreground">Normal</span>}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
                      <time dateTime={o.dueDate}>{formatDate(o.dueDate)}</time>
                      {due && <span className="ml-1.5 font-medium">{due === 'late' ? 'Late' : 'At risk'}</span>}
                    </span>
                  </td>
                  <td className="px-3 py-2.5"><ExpiryText expiresOn={o.expiresOn} expired={o.expired} /></td>
                  <td className="px-3 py-2.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={o.status} />
                      {o.shortages.length > 0 && <MaterialShortBadge />}
                    </span>
                  </td>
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
