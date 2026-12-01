import Link from 'next/link';
import { deviceTitle } from '@/lib/device-ids';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { ExpiryText } from '@/components/expiry-text';
import { LotLink } from '@/components/lot-link';
import { buttonVariants } from '@/components/ui/button';
import { getDb } from '@/shared/db/client';
import { findOrdersForTrace, listOrders, type OrderCard } from '@/modules/production';
import { getOrderLots } from '@/modules/inventory';
import { timeline } from '@/modules/traceability';
import { historyRows } from '@/lib/order-history';
import { formatDateTime, formatQty } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Trace' };

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const th = 'px-3 py-2 text-left font-normal';
const td = 'px-3 py-2.5 align-top';
const field = 'h-8 rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';
const textLink = 'rounded-sm underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30';

/**
 * Trace back (ADR-36): a device serial, a device lot or an order code leads to the order, its
 * customer, who did each step on which machine, and the material lots that went in.
 */
export default async function TracePage({ searchParams }: { searchParams: Promise<Params> }) {
  const q = one((await searchParams).q)?.trim() ?? '';
  const db = getDb();
  const now = new Date();
  const found = q ? findOrdersForTrace(db, q, now) : [];
  const example = listOrders(db, { status: 'COMPLETED' }, now).find((o) => o.deviceIds.length > 0)?.deviceIds[0];
  return (
    <>
      <PageHeader title="Trace"
        description="Enter a device serial number, a device lot number or an order code to see who it was made for, who made it on which machine, and the material lots that went in." />
      <form method="get" action="/trace" role="search" aria-label="Trace a device" className="mb-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[0.8125rem] font-medium">
          Serial, lot or order
          <input type="search" name="q" defaultValue={q} autoComplete="off" spellCheck={false}
            placeholder={example ? `e.g. ${example}` : 'e.g. SN-CRANIAL-261129-01'} className={cn(field, 'w-80 font-mono')} />
        </label>
        <button type="submit" className={buttonVariants({ size: 'sm' })}>Trace</button>
      </form>
      {q && found.length === 0 && (
        <p role="status" className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
          Nothing found for <span className="font-mono">{q}</span>. Serials and lots are assigned when an order finishes.
        </p>
      )}
      <div className="grid gap-8">
        {found.map((o) => <TraceResult key={o.id} order={o} query={q} />)}
      </div>
    </>
  );
}

function TraceResult({ order, query }: { order: OrderCard; query: string }) {
  const db = getDb();
  const made = historyRows(timeline(db, order.id)).filter((h) => h.text.startsWith('Started'));
  const lots = getOrderLots(db, order.id);
  const facts: [string, React.ReactNode][] = [
    ['Order', <Link key="o" href={`/orders/${encodeURIComponent(order.code)}`} className={cn(textLink, 'font-medium')}>{order.code}</Link>],
    ['Product', `${order.product} · revision ${order.productRevision}`],
    ['Customer', order.customer?.name ?? '–'],
    ['Case', order.caseRef.trim() || '–'],
    ['Quantity', String(order.quantity)],
    [deviceTitle(order), (
      <span key="d" className="font-mono text-[0.8125rem]">
        {order.deviceIds.length === 0 ? '–' : order.deviceIds.map((d, i) => (
          <span key={d}>{i > 0 && ', '}{d.toUpperCase() === query.toUpperCase() ? <mark className="rounded-sm bg-primary/15 px-0.5 text-foreground">{d}</mark> : d}</span>
        ))}
      </span>
    )],
    ['Expires', <ExpiryText key="e" expiresOn={order.expiresOn} expired={order.expired} />],
    ['Status', <StatusBadge key="s" status={order.status} />],
  ];
  return (
    <section aria-label={`Trace of ${order.code}`} className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{order.code} · {order.product}</h2>
        <Link href={`/orders/${encodeURIComponent(order.code)}/record`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Device history record
        </Link>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
        {facts.map(([k, v]) => (
          <div key={k} className="bg-card px-3 py-2">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="mt-0.5 font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table aria-label={`Who made ${order.code}`} className="w-full text-sm">
            <caption className="px-3 pt-2.5 text-left font-medium">Who made it</caption>
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr><th scope="col" className={th}>Step</th><th scope="col" className={th}>Done by</th><th scope="col" className={th}>Machine</th><th scope="col" className={th}>Started</th></tr>
            </thead>
            <tbody>
              {made.map((h) => (
                <tr key={h.id} className="border-b border-border last:border-0">
                  <td className={td}>{h.text.replace(/^Started /, '')}</td>
                  <td className={td}>{h.doneBy ?? '–'}</td>
                  <td className={cn(td, 'font-mono text-[0.8125rem]')}>{h.machine ?? '–'}</td>
                  <td className={cn(td, 'whitespace-nowrap tabular-nums')}><time dateTime={h.at}>{formatDateTime(h.at)}</time></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table aria-label={`Material lots in ${order.code}`} className="w-full text-sm">
            <caption className="px-3 pt-2.5 text-left font-medium">Material lots that went in</caption>
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr><th scope="col" className={th}>Material</th><th scope="col" className={th}>Lot</th><th scope="col" className={cn(th, 'text-right')}>Used</th></tr>
            </thead>
            <tbody>
              {lots.length === 0 && <tr><td colSpan={3} className={cn(td, 'text-muted-foreground')}>No material used yet.</td></tr>}
              {lots.map((l) => (
                <tr key={`${l.resourceId}|${l.lot}`} className="border-b border-border last:border-0">
                  <td className={td}>{l.resourceName}</td>
                  <td className={td}>{l.lot === null ? 'Not recorded' : <LotLink lot={l.lot} held={l.onHold} />}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatQty(l.quantity, l.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
