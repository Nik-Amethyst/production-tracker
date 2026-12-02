import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { ExpiryText } from '@/components/expiry-text';
import { ArrowUp, PackageCheck, RotateCcw } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { MaterialShortBadge } from '@/components/material-short-badge';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listOrderRows, listOrders, readyToShip, type CustomerOrderView, type OrderCard, type OrderFilter } from '@/modules/production';
import { MultiSelectFilter } from '@/components/multi-select-filter';
import { SearchSelect, type Suggestion } from '@/components/search-select';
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
const many = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const field = 'h-8 rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const db = getDb();
  // Orders sit at stations: filter by any station, archived ones included (history still points there).
  const stepList = listStations(db, { includeArchived: true });
  const q = one(sp.q)?.trim() || undefined;
  // Status and step take several values (?status=ACTIVE&status=COMPLETED); unknown ones are ignored.
  const statuses = STATUSES.filter((s) => many(sp.status).includes(s));
  const priority = PRIORITIES.find((p) => p === one(sp.priority));
  const steps = stepList.filter((s) => many(sp.step).includes(s.code));
  const late = one(sp.late) === '1';
  const atRisk = one(sp.atRisk) === '1';
  const short = one(sp.short) === '1';
  const subs = one(sp.sub) === '1';
  const filter: OrderFilter = {
    q, statuses: statuses.length ? statuses : undefined, priority, stepIds: steps.length ? steps.map((s) => s.id) : undefined,
    late: late || undefined, atRisk: atRisk || undefined, short: short || undefined, subOrders: subs || undefined,
  };
  const now = new Date();
  const rows = listOrderRows(db, filter, now);
  const suggestions = searchSuggestions(listOrders(db, { subOrders: true }, now));
  const filtered = Object.values(filter).some((v) => v !== undefined);
  return (
    <>
      <PageHeader title="Orders" description="All orders, newest first. A customer order (CO-…) of several products is one order; its item orders, and sub-orders (SUB-…) making parts, are shown when you ask." />
      <form method="get" action="/orders" role="search" aria-label="Filter orders" className="mb-3 flex flex-wrap items-end gap-3">
        <SearchSelect name="q" label="Search" defaultValue={q ?? ''} suggestions={suggestions}
          placeholder="Code, product, case, customer, serial or lot" />
        <MultiSelectFilter name="status" label="Status" defaultValue={statuses}
          options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
        <MultiSelectFilter name="step" label="Step" defaultValue={steps.map((s) => s.code)}
          options={stepList.map((s) => ({ value: s.code, label: s.name }))} />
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
        <button type="submit" className={buttonVariants({ className: "px-3" })}>
          Apply
        </button>
        <Link href="/orders" className="flex h-8 items-center rounded-sm px-1 text-sm text-muted-foreground underline-offset-3 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
          Clear
        </Link>
      </form>
      <p aria-live="polite" className="mb-2 text-[0.8125rem] text-muted-foreground tabular-nums">
        {rows.length} {rows.length === 1 ? 'order' : 'orders'}
      </p>
      {rows.length === 0 ? (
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
            {rows.flatMap((r) => (r.kind === 'ORDER'
              ? [<OrderRow key={r.order.id} o={r.order} />]
              : [<GroupRow key={`co-${r.group.id}`} g={r.group} />, ...(subs ? r.items.map((o) => <OrderRow key={o.id} o={o} />) : [])]))}
          </tbody>
        </table>
      </div>
      )}
    </>
  );
}

function OrderRow({ o }: { o: OrderCard }) {
  const due = o.late ? 'late' : o.atRisk ? 'risk' : null;
  const forCode = o.parent?.code ?? o.customerOrder?.code;
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-3 py-2.5">
        <Link href={`/orders/${o.code}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
          {o.code}
        </Link>
        {forCode && <span className="block text-[0.8125rem] text-muted-foreground">for {forCode}</span>}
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
      <td className="px-3 py-2.5"><PriorityText urgent={o.priority === 'URGENT'} /></td>
      <td className="px-3 py-2.5 whitespace-nowrap"><DueText dueDate={o.dueDate} due={due} /></td>
      <td className="px-3 py-2.5"><ExpiryText expiresOn={o.expiresOn} expired={o.expired} /></td>
      <td className="px-3 py-2.5">
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={o.status} />
          {o.shortages.length > 0 && <MaterialShortBadge />}
        </span>
      </td>
    </tr>
  );
}

/** A customer order (ADR-49): its products, how many items are finished, and whether it can ship. */
function GroupRow({ g }: { g: CustomerOrderView }) {
  const live = g.items.filter((o) => o.status !== 'CANCELLED');
  const ready = readyToShip(g);
  const atRisk = g.status === 'ACTIVE' && g.items.some((o) => o.atRisk);
  const due = g.late ? 'late' : atRisk ? 'risk' : null;
  return (
    <tr className="border-b border-border last:border-0" data-testid="customer-order-row">
      <td className="px-3 py-2.5">
        <Link href={`/orders/${g.code}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
          {g.code}
        </Link>
        <span className="block text-[0.8125rem] text-muted-foreground">{g.items.length} {g.items.length === 1 ? 'item' : 'items'}</span>
      </td>
      <td className="px-3 py-2.5">{g.items.map((o) => `${o.product} × ${o.quantity}`).join(', ')}</td>
      <td className="px-3 py-2.5">{g.items[0]?.customer?.name ?? <span className="text-muted-foreground">–</span>}</td>
      <td className="px-3 py-2.5 text-muted-foreground">{g.status === 'ACTIVE' ? `${g.finished} of ${live.length} items finished` : '—'}</td>
      <td className="px-3 py-2.5 text-muted-foreground">—</td>
      <td className="px-3 py-2.5" data-testid="location">
        {g.shipped ? 'Shipped'
          : ready ? <span className="inline-flex items-center gap-1 font-medium"><PackageCheck aria-hidden className="size-3.5" />Ready to ship</span>
          : g.status === 'CANCELLED' ? '—' : 'In production'}
      </td>
      <td className="px-3 py-2.5"><PriorityText urgent={g.items.some((o) => o.priority === 'URGENT')} /></td>
      <td className="px-3 py-2.5 whitespace-nowrap"><DueText dueDate={g.dueDate} due={due} /></td>
      <td className="px-3 py-2.5 text-muted-foreground">–</td>
      <td className="px-3 py-2.5">
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={g.status} />
          {g.items.some((o) => o.status === 'ACTIVE' && o.shortages.length > 0) && <MaterialShortBadge />}
        </span>
      </td>
    </tr>
  );
}

function PriorityText({ urgent }: { urgent: boolean }) {
  return urgent
    ? <span className="inline-flex items-center gap-1 font-medium"><ArrowUp aria-hidden className="size-3.5" />Urgent</span>
    : <span className="text-muted-foreground">Normal</span>;
}

function DueText({ dueDate, due }: { dueDate: string; due: 'late' | 'risk' | null }) {
  return (
    <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
      <time dateTime={dueDate}>{formatDate(dueDate)}</time>
      {due && <span className="ml-1.5 font-medium">{due === 'late' ? 'Late' : 'At risk'}</span>}
    </span>
  );
}

/** What the search box suggests: order and customer order codes, products, customers and cases. */
function searchSuggestions(cards: OrderCard[]): Suggestion[] {
  const out = new Map<string, Suggestion>();
  const add = (value: string | undefined | null, kind: string) => {
    const v = value?.trim();
    if (v && !out.has(`${kind}|${v}`)) out.set(`${kind}|${v}`, { value: v, kind });
  };
  for (const o of [...cards].sort((a, b) => b.id - a.id)) {
    add(o.code, o.code.startsWith('SUB-') ? 'Sub-order' : 'Order');
    add(o.customerOrder?.code, 'Customer order');
    add(o.product, 'Product');
    add(o.customer?.name, 'Customer');
    add(o.caseRef, 'Case');
  }
  return [...out.values()];
}
