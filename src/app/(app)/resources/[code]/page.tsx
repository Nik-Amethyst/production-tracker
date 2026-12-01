import Link from 'next/link';
import { ExpiryText } from '@/components/expiry-text';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { IfCan } from '@/components/permissions';
import { PageHeader } from '@/components/page-header';
import { ConsumptionChart } from '@/components/consumption-chart';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import {
  STOCK, getConsumptionByDay, getConsumptionTotals, getResourceByCode, getResourceLedger, isStocked, listLots, listSerials,
  type Movement, type ResourceView,
} from '@/modules/inventory';
import { listOrders } from '@/modules/production';
import { roundQty } from '@/shared/qty';
import { LotLink } from '@/components/lot-link';
import { consumptionSeries } from '@/lib/consumption-series';
import { safeDecode } from '@/lib/order-history';
import { formatDateTime, formatQty } from '@/shared/format';
import { cn } from '@/lib/utils';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: safeDecode(code) ?? 'Resource not found' };
}

const th = 'px-3 py-2 font-normal';
const TYPE: Record<Movement['type'], string> = {
  RESTOCK: 'Restock', RESERVE: 'Reserve', RELEASE: 'Release', CONSUME: 'Consume', ADJUST: 'Adjust',
};
const KIND = { MATERIAL: 'Material', MACHINE: 'Machine', PRODUCT: 'Product (component)' } as const;

/** Sign by effect: restock/consume change on hand; reserve/release change only the reserved amount. */
function effect(m: Movement, unit: string): string {
  const q = formatQty(m.quantity, unit);
  switch (m.type) {
    case 'RESTOCK': return `+${q}`;
    case 'CONSUME': return `−${q}`;
    case 'RESERVE': return `reserved +${q}`;
    case 'RELEASE': return `reserved −${q}`;
    default: return m.quantity < 0 ? `−${formatQty(Math.abs(m.quantity), unit)}` : `+${q}`;
  }
}

export default async function ResourceDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const db = getDb();
  const decoded = safeDecode(code);
  const resource = decoded === null ? null : getResourceByCode(db, decoded);
  if (!resource) notFound();

  const ledger = getResourceLedger(db, resource.id);
  const now = new Date();
  const series = consumptionSeries(getConsumptionByDay(db, 14, now), resource.id, now, 14);
  const t = getConsumptionTotals(db, now).find((x) => x.resourceId === resource.id);
  const isMaterial = isStocked(resource.kind);
  // ADR-47: where it is. A step in progress has taken its quantity to where it runs; the rest is in Stock.
  const atSteps = isMaterial ? listOrders(db, { status: 'ACTIVE', subOrders: true }, now)
    .filter((o) => o.stage === 'IN_PROGRESS' && o.operation)
    .flatMap((o) => o.operation!.recipe.filter((r) => r.resourceId === resource.id)
      .map((r) => ({ location: o.location, order: o.code, quantity: roundQty(r.quantityPerUnit * o.quantity) })))
    : [];
  const inStock = roundQty(Math.max(0, resource.onHand - atSteps.reduce((a, b) => a + b.quantity, 0)));
  const serials = resource.hasSerial ? listSerials(db, resource.id) : [];
  // In the order steps take them (ADR-35): earliest expiry first, then oldest; held and expired lots last.
  const blocked = (l: { onHold: boolean; expired: boolean }) => (l.onHold || l.expired ? 1 : 0);
  const lots = (isMaterial ? listLots(db).filter((l) => l.resourceId === resource.id && l.remaining > 0) : [])
    .sort((a, b) => blocked(a) - blocked(b)
      || (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999')
      || a.firstAt.localeCompare(b.firstAt));

  return (
    <>
      <Link href="/resources" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />All resources
      </Link>
      <PageHeader
        actions={isMaterial && resource.active ? (
          <IfCan permission="receipts.manage">
            <Link href={`/receipts/new?material=${encodeURIComponent(resource.code)}`} className={buttonVariants()}>
              Receive stock
            </Link>
          </IfCan>
        ) : undefined}
        title={resource.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span>{KIND[resource.kind]}</span>
            <span aria-hidden>·</span>
            <span>Measured in {resource.unit}</span>
            {isMaterial && resource.isLow && (
              <Badge variant="outline" className="border-risk/40 text-risk">Low</Badge>
            )}
          </span>
        }
      />
      <div className="grid gap-8">
        <section aria-labelledby="summary-h" className="grid gap-3">
          <h2 id="summary-h" className="text-base font-semibold">Summary</h2>
          <Summary resource={resource} total={t?.total ?? 0} last14={t?.last14Days ?? 0} />
        </section>
        {isMaterial && (
          <section aria-labelledby="where-h" className="grid gap-3">
            <h2 id="where-h" className="text-base font-semibold">Where it is</h2>
            <ul aria-label="Locations" className="grid gap-1 tabular-nums">
              <li data-testid="location-row"><span className="font-medium">{STOCK}</span>: {formatQty(inStock, resource.unit)}</li>
              {atSteps.map((a) => (
                <li key={`${a.order}-${a.location}`} data-testid="location-row">
                  <span className="font-medium">{a.location}</span>: {formatQty(a.quantity, resource.unit)}{' '}
                  <span className="text-muted-foreground">for <Link href={`/orders/${a.order}`} className="underline underline-offset-3">{a.order}</Link></span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {serials.length > 0 && (
          <section aria-labelledby="serials-h" className="grid gap-3">
            <h2 id="serials-h" className="text-base font-semibold">Serial numbers</h2>
            <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
              <table aria-label="Serial numbers" className="w-full min-w-[28rem] text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className={cn(th, 'text-left')}>Serial</th>
                    <th scope="col" className={cn(th, 'text-left')}>Lot</th>
                    <th scope="col" className={cn(th, 'text-left')}>Location</th>
                  </tr>
                </thead>
                <tbody>
                  {serials.map((u) => (
                    <tr key={u.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-mono text-[0.8125rem]">{u.serial}</td>
                      <td className="px-3 py-2">{u.lot ?? '–'}</td>
                      <td className="px-3 py-2">{u.location}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        {isMaterial && (
          <section aria-labelledby="lots-h" className="grid gap-3">
            <h2 id="lots-h" className="text-base font-semibold">Lots on hand</h2>
            {lots.length === 0 ? (
              <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
                Nothing on hand.
              </p>
            ) : (
              <div role="region" aria-label="Lots on hand table" tabIndex={0}
                className="relative overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                <table aria-label="Lots on hand" className="w-full min-w-[28rem] text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className={cn(th, 'text-left')}>Lot · used next first</th>
                      <th scope="col" className={cn(th, 'text-left')}>Expires</th>
                      <th scope="col" className={cn(th, 'text-right')}>Received</th>
                      <th scope="col" className={cn(th, 'text-right')}>Left</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lots.map((l) => (
                      <tr key={l.lot} className="border-b border-border last:border-0">
                        <td className="px-3 py-2.5"><LotLink lot={l.lot} held={l.onHold} /></td>
                        <td className="px-3 py-2.5"><ExpiryText expiresOn={l.expiresOn} expired={l.expired} /></td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(l.received, l.unit)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(l.remaining, l.unit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
        <section aria-labelledby="consumption-h" className="grid gap-3">
          <h2 id="consumption-h" className="text-base font-semibold">Consumption last 14 days</h2>
          {series.total === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
              No consumption in the last 14 days
            </p>
          ) : (
            <div className="rounded-lg border border-border bg-card p-4">
              <ConsumptionChart name={resource.name} unit={resource.unit} points={series.points} variant="bar" height={200} />
            </div>
          )}
        </section>
        <section aria-labelledby="ledger-h" className="grid gap-3">
          <h2 id="ledger-h" className="text-base font-semibold">Ledger</h2>
          {ledger.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-muted-foreground">
              No movements yet.
            </p>
          ) : (
            <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
              <table aria-label="Ledger" className="w-full min-w-[52rem] text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className={cn(th, 'text-left')}>Time</th>
                    <th scope="col" className={cn(th, 'text-left')}>Type</th>
                    <th scope="col" className={cn(th, 'text-right')}>Quantity</th>
                    <th scope="col" className={cn(th, 'text-left')}>Order / receipt</th>
                    <th scope="col" className={cn(th, 'text-left')}>Lot</th>
                    <th scope="col" className={cn(th, 'text-left')}>By</th>
                    <th scope="col" className={cn(th, 'text-left')}>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((m) => (
                    <tr key={m.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                        <time dateTime={m.at}>{formatDateTime(m.at)}</time>
                      </td>
                      <td className="px-3 py-2.5">{TYPE[m.type]}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{effect(m, resource.unit)}</td>
                      <td className="px-3 py-2.5">
                        {m.orderCode
                          ? <Link href={`/orders/${m.orderCode}`} className="rounded-sm underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">{m.orderCode}</Link>
                          : m.receiptCode
                            ? <Link href={`/receipts/${m.receiptCode}`} className="rounded-sm underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">{m.receiptCode}</Link>
                            : <span className="text-muted-foreground">–</span>}
                      </td>
                      <td className="px-3 py-2.5">{isMaterial && (m.type === 'RESTOCK' || m.type === 'CONSUME') ? <LotLink lot={m.type === 'RESTOCK' ? m.lot ?? '' : m.lot} /> : <span className="text-muted-foreground">–</span>}</td>
                      <td className="px-3 py-2.5">{m.actor?.trim() || 'Unknown'}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{m.note || '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function Summary({ resource, total, last14 }: { resource: ResourceView; total: number; last14: number }) {
  const u = resource.unit;
  const items: [string, string][] = isStocked(resource.kind)
    ? [
        ['On hand', formatQty(resource.onHand, u)],
        ['Reserved', formatQty(resource.reserved, u)],
        ['Available', formatQty(Math.max(0, resource.available), u)],
        ...(resource.held > 0 ? [['On hold', formatQty(resource.held, u)] as [string, string]] : []),
        ...(resource.expired > 0 ? [['Expired', formatQty(resource.expired, u)] as [string, string]] : []),
        ['Minimum', resource.lowStockThreshold === null ? '–' : formatQty(resource.lowStockThreshold, u)],
      ]
    : [
        ['Total consumed', formatQty(total, u)],
        ['Last 14 days', formatQty(last14, u)],
      ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="bg-card px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className={cn('mt-0.5 text-lg font-semibold tabular-nums', k === 'Available' && resource.isLow && 'text-risk')}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
