import Link from 'next/link';
import { RotateCcw } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { listCustomerOrders, listOrders, type OrderCard, type OrderFilter } from '@/modules/production';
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
  const now = new Date();
  const matching = listOrders(db, filter, now).filter((o) => o.customer?.id === user.customerId);
  // One row per customer order (ADR-41) with any item that matches, then orders the factory
  // entered for them without one (each is a single item).
  const hit = new Set(matching.map((o) => o.customerOrder?.code).filter(Boolean));
  const rows: Row[] = [
    ...listCustomerOrders(db, user.customerId, now).filter((c) => hit.has(c.code)).map((c) => ({
      code: c.code, caseRef: c.caseRef, dueDate: c.dueDate, status: c.status, items: c.items,
    })),
    ...matching.filter((o) => !o.customerOrder).map((o) => ({ code: o.code, caseRef: o.caseRef, dueDate: o.dueDate, status: o.status, items: [o] })),
  ];
  const filtered = Object.values(filter).some((v) => v !== undefined);

  return (
    <>
      <PageHeader title="Orders" description="All your orders, newest first." />
      <form method="get" action="/portal/orders" role="search" aria-label="Filter orders" className="mb-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Search
          <input type="search" name="q" defaultValue={q ?? ''} placeholder="Order, product, case, serial or lot" className={cn(field, 'w-72 max-w-full')} />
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
        {rows.length} {rows.length === 1 ? 'order' : 'orders'}
      </p>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-muted-foreground">
          {filtered
            ? <>No orders match these filters — <Link href="/portal/orders" className="underline underline-offset-3">clear filters</Link></>
            : <>No orders yet. <Link href="/portal/orders/new" className="font-medium text-primary underline-offset-3 hover:underline">Place your first order</Link>.</>}
        </div>
      ) : (
        <div role="region" aria-label="Orders table" tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <table aria-label="Orders" className="w-full min-w-[52rem] text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>Order</th>
                <th scope="col" className={th}>Items</th>
                <th scope="col" className={th}>Case</th>
                <th scope="col" className={th}>Needed by</th>
                <th scope="col" className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const late = r.status === 'ACTIVE' && r.items.some((o) => o.late);
                const risk = !late && r.status === 'ACTIVE' && r.items.some((o) => o.atRisk);
                const done = r.items.filter((o) => o.status === 'COMPLETED').length;
                return (
                  <tr key={r.code} className="border-b border-border align-top last:border-0">
                    <td className="px-3 py-2.5">
                      <Link href={`/portal/orders/${encodeURIComponent(r.code)}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                        {r.code}
                      </Link>
                      {r.items.length > 1 && <span className="block text-[0.8125rem] text-muted-foreground tabular-nums">{done} of {r.items.length} items finished</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <ul aria-label={`Items of ${r.code}`} className="grid gap-1.5">
                        {r.items.map((o) => <ItemLine key={o.id} order={o} showCode={o.code !== r.code} />)}
                      </ul>
                    </td>
                    <td className="px-3 py-2.5">{r.caseRef.trim() || <span className="text-muted-foreground">—</span>}</td>
                    <td className={cn('px-3 py-2.5 tabular-nums', late && 'text-late', risk && 'text-risk')}>
                      <time dateTime={r.dueDate}>{formatDate(r.dueDate)}</time>
                      {(late || risk) && <span className="ml-1.5 font-medium">{late ? 'Late' : 'At risk'}</span>}
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge status={r.status} /></td>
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

type Row = { code: string; caseRef: string; dueDate: string; status: OrderCard['status']; items: OrderCard[] };

/** One item: its product and quantity, where it is (or its serial/lot and expiry once finished). */
function ItemLine({ order: o, showCode }: { order: OrderCard; showCode: boolean }) {
  return (
    <li className="grid gap-0.5">
      <span>
        {o.product} <span className="text-muted-foreground">× {o.quantity}</span>{' '}
        {showCode && <Link href={`/portal/orders/${encodeURIComponent(o.code)}`} className="text-[0.8125rem] text-muted-foreground tabular-nums underline-offset-3 hover:underline">{o.code}</Link>}
        {o.reworkCount > 0 && <Badge variant="outline" className="ml-1.5 text-muted-foreground"><RotateCcw aria-hidden />Rework ×{o.reworkCount}</Badge>}
      </span>
      <span className="text-[0.8125rem] text-muted-foreground">
        {o.status === 'ACTIVE' && o.stepName
          ? `${o.stage === 'IN_PROGRESS' ? 'In progress at' : 'Waiting for'} ${o.stepName}`
          : o.status === 'COMPLETED'
            ? <>Finished{o.deviceIds.length > 0 && <> · <span className="font-mono">{o.deviceIds.join(', ')}</span></>}
              {o.expiresOn && <> · expires <ExpiryText expiresOn={o.expiresOn} expired={o.expired} /></>}</>
            : 'Cancelled'}
      </span>
    </li>
  );
}
