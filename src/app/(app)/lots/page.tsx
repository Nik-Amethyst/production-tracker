import Link from 'next/link';
import { ExpiryText } from '@/components/expiry-text';
import { ChevronLeft, Download } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { LotLink, OnHoldBadge } from '@/components/lot-link';
import { LotHoldButton } from '@/components/lot-hold-button';
import { getDb } from '@/shared/db/client';
import { getLotUses, listLotHolds, listLots, type LotHold, type LotSummary } from '@/modules/inventory';
import { getOrderByCode, type OrderCard } from '@/modules/production';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Lots' };

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const th = 'px-3 py-2 font-normal';
const field = 'h-8 rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';
const textLink = 'rounded-sm underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30';

export default async function LotsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const lot = one(sp.lot)?.trim();
  return lot ? <LotTrace lot={lot} /> : <LotList q={one(sp.q)?.trim() ?? ''} />;
}

/** Every lot, newest first, with a search on the lot name or material. */
function LotList({ q }: { q: string }) {
  const all = listLots(getDb());
  const needle = q.toLowerCase();
  const lots = needle
    ? all.filter((l) => l.lot.toLowerCase().includes(needle) || l.resourceName.toLowerCase().includes(needle))
    : all;
  return (
    <>
      <PageHeader title="Lots"
        description="Every material lot received, soonest expiry first: what is left, and the orders that used it. Expired lots are not used. Open a lot to see everything it went into." />
      <form method="get" action="/lots" role="search" aria-label="Search lots" className="mb-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[0.8125rem] text-muted-foreground">
          Search
          <input type="search" name="q" defaultValue={q} placeholder="Lot or material" className={cn(field, 'w-56')} />
        </label>
        <button type="submit" className="h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/30">
          Search
        </button>
        {q && <Link href="/lots" className={cn(textLink, 'flex h-8 items-center px-1 text-sm text-muted-foreground hover:text-foreground')}>Clear</Link>}
      </form>
      <p aria-live="polite" className="mb-2 text-[0.8125rem] text-muted-foreground tabular-nums">
        {lots.length} {lots.length === 1 ? 'lot' : 'lots'}
      </p>
      {lots.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-muted-foreground">
          {q ? 'No lots match this search.' : 'No stock received yet.'}
        </div>
      ) : (
        <div role="region" aria-label="Lots table" tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <table aria-label="Lots" className="w-full min-w-[54rem] text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={cn(th, 'text-left')}>Lot</th>
                <th scope="col" className={cn(th, 'text-left')}>Material</th>
                <th scope="col" className={cn(th, 'text-left')}>Expires</th>
                <th scope="col" className={cn(th, 'text-left')}>First received</th>
                <th scope="col" className={cn(th, 'text-right')}>Received</th>
                <th scope="col" className={cn(th, 'text-right')}>Left</th>
                <th scope="col" className={cn(th, 'text-right')}>Used by</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((l) => (
                <tr key={`${l.resourceId}|${l.lot}`} className="border-b border-border last:border-0">
                  <td className="px-3 py-2.5 whitespace-nowrap"><LotLink lot={l.lot} held={l.onHold} /></td>
                  <td className="px-3 py-2.5">
                    <Link href={`/resources/${encodeURIComponent(l.resourceCode)}`} className={textLink}>{l.resourceName}</Link>
                  </td>
                  <td className="px-3 py-2.5"><ExpiryText expiresOn={l.expiresOn} expired={l.expired && l.remaining > 0} /></td>
                  <td className="px-3 py-2.5 whitespace-nowrap tabular-nums"><time dateTime={l.firstAt}>{formatDate(l.firstAt)}</time></td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(l.received, l.unit)}</td>
                  <td className={cn('px-3 py-2.5 text-right tabular-nums', l.remaining === 0 && 'text-muted-foreground')}>
                    {l.remaining === 0 ? 'Used up' : formatQty(l.remaining, l.unit)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {l.orderCodes.length} {l.orderCodes.length === 1 ? 'order' : 'orders'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Forward trace: where one lot came from and every order it went into (ADR-26). */
function LotTrace({ lot }: { lot: string }) {
  const db = getDb();
  const now = new Date();
  const lots = listLots(db, { lot });
  const uses = getLotUses(db, lot);
  const orders = new Map<string, OrderCard | null>();
  for (const u of uses) if (!orders.has(u.orderCode)) orders.set(u.orderCode, getOrderByCode(db, u.orderCode, now));
  const active = [...orders.values()].filter((o) => o?.status === 'ACTIVE').length;
  const holds = listLotHolds(db, { lot });
  const current = holds.filter((h) => h.releasedAt === null);
  const name = (id: number) => lots.find((l) => l.resourceId === id)?.resourceName ?? 'Material';

  return (
    <>
      <Link href="/lots" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />All lots
      </Link>
      <PageHeader title={`Lot ${lot}`}
        actions={current.length > 0 ? <OnHoldBadge /> : undefined}
        description={lots.length === 0
          ? 'No stock was received under this lot.'
          : `${lots.map((l) => l.resourceName).join(', ')} · used by ${orders.size} ${orders.size === 1 ? 'order' : 'orders'}${active ? `, ${active} still in production` : ''}`} />
      {lots.length > 0 && (
        <div className="grid gap-8">
          {current.map((h) => (
            <section key={h.id} aria-label={`Hold on ${name(h.resourceId)} lot ${lot}`}
              className="grid gap-1 rounded-lg border border-late/40 bg-card px-4 py-3">
              <h2 className="font-semibold text-late">{name(h.resourceId)} lot {lot} is on hold</h2>
              <p>{h.reason}</p>
              <p className="text-[0.8125rem] text-muted-foreground tabular-nums">
                {h.heldBy?.trim() || 'Unknown'} · <time dateTime={h.heldAt}>{formatDateTime(h.heldAt)}</time>
                {active > 0 && ` · check the ${active} active ${active === 1 ? 'order' : 'orders'} below`}
              </p>
            </section>
          ))}
          <section aria-labelledby="received-h" className="grid gap-3">
            <h2 id="received-h" className="text-base font-semibold">Received</h2>
            <Received lots={lots} />
          </section>
          <section aria-labelledby="used-h" className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="used-h" className="text-base font-semibold">Used in orders</h2>
              {uses.length > 0 && (
                <a href={`/lots/export?lot=${encodeURIComponent(lot)}`} download
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  <Download aria-hidden />Download CSV
                </a>
              )}
            </div>
            {uses.length === 0 ? (
              <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
                No order has used this lot yet.
              </p>
            ) : (
              <div role="region" aria-label="Used in orders table" tabIndex={0}
                className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <table aria-label="Used in orders" className="w-full min-w-[68rem] text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className={cn(th, 'text-left')}>Order</th>
                      <th scope="col" className={cn(th, 'text-left')}>Product</th>
                      <th scope="col" className={cn(th, 'text-left')}>Customer</th>
                      <th scope="col" className={cn(th, 'text-left')}>Case</th>
                      <th scope="col" className={cn(th, 'text-left')}>Devices</th>
                      <th scope="col" className={cn(th, 'text-left')}>Material</th>
                      <th scope="col" className={cn(th, 'text-right')}>Used</th>
                      <th scope="col" className={cn(th, 'text-left')}>First used</th>
                      <th scope="col" className={cn(th, 'text-left')}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uses.map((u) => {
                      const o = orders.get(u.orderCode);
                      return (
                        <tr key={`${u.orderId}|${u.resourceId}`} className="border-b border-border last:border-0">
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <Link href={`/orders/${encodeURIComponent(u.orderCode)}`} className={cn(textLink, 'font-medium')}>{u.orderCode}</Link>
                          </td>
                          <td className="px-3 py-2.5">{o?.product ?? '–'}</td>
                          <td className="px-3 py-2.5">{o?.customer?.name ?? <span className="text-muted-foreground">–</span>}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">{o?.caseRef.trim() || <span className="text-muted-foreground">–</span>}</td>
                          <td className="px-3 py-2.5 font-mono text-[0.8125rem]">{o?.deviceIds.join(', ') || <span className="font-sans text-muted-foreground">–</span>}</td>
                          <td className="px-3 py-2.5">{u.resourceName}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(u.quantity, u.unit)}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap tabular-nums"><time dateTime={u.firstAt}>{formatDateTime(u.firstAt)}</time></td>
                          <td className="px-3 py-2.5">{o ? <StatusBadge status={o.status} /> : '–'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {holds.length > 0 && (
            <section aria-labelledby="holds-h" className="grid gap-3">
              <h2 id="holds-h" className="text-base font-semibold">Hold history</h2>
              <HoldHistory holds={holds} name={name} />
            </section>
          )}
        </div>
      )}
    </>
  );
}

function HoldHistory({ holds, name }: { holds: LotHold[]; name: (id: number) => string }) {
  return (
    <ol aria-label="Hold history" className="grid rounded-lg border border-border bg-card">
      {holds.map((h) => (
        <li key={h.id} className="grid gap-0.5 border-b border-border px-3 py-2.5 last:border-0">
          <span>
            <span className="font-medium">{name(h.resourceId)}</span> held: {h.reason}
          </span>
          <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
            {h.heldBy?.trim() || 'Unknown'} · <time dateTime={h.heldAt}>{formatDateTime(h.heldAt)}</time>
            {h.releasedAt
              ? <> · released by {h.releasedBy?.trim() || 'Unknown'} · <time dateTime={h.releasedAt}>{formatDateTime(h.releasedAt)}</time></>
              : ' · still on hold'}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Received({ lots }: { lots: LotSummary[] }) {
  return (
    <div role="region" aria-label="Received table" tabIndex={0}
      className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <table aria-label="Received" className="w-full min-w-[44rem] text-sm">
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={cn(th, 'text-left')}>Material</th>
            <th scope="col" className={cn(th, 'text-left')}>Receipts</th>
            <th scope="col" className={cn(th, 'text-left')}>Expires</th>
            <th scope="col" className={cn(th, 'text-right')}>Received</th>
            <th scope="col" className={cn(th, 'text-right')}>Left</th>
            <th scope="col" className={cn(th, 'text-right')}><span className="sr-only">Hold</span></th>
          </tr>
        </thead>
        <tbody>
          {lots.map((l) => (
            <tr key={l.resourceId} className="border-b border-border last:border-0">
              <td className="px-3 py-2.5">
                <Link href={`/resources/${encodeURIComponent(l.resourceCode)}`} className={textLink}>{l.resourceName}</Link>
              </td>
              <td className="px-3 py-2.5">
                {l.receiptCodes.length === 0 ? <span className="text-muted-foreground">–</span> : l.receiptCodes.map((c, i) => (
                  <span key={c}>{i > 0 && ', '}<Link href={`/receipts/${encodeURIComponent(c)}`} className={textLink}>{c}</Link></span>
                ))}
              </td>
              <td className="px-3 py-2.5"><ExpiryText expiresOn={l.expiresOn} expired={l.expired && l.remaining > 0} /></td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(l.received, l.unit)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{l.remaining === 0 ? 'Used up' : formatQty(l.remaining, l.unit)}</td>
              <td className="px-3 py-2 text-right">
                <LotHoldButton resourceId={l.resourceId} resourceName={l.resourceName} lot={l.lot} onHold={l.onHold} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
