import Link from 'next/link';
import { deviceTitle } from '@/lib/device-ids';
import { periodText } from '@/shared/dates';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { PrintButton } from '@/components/print-button';
import { getDb } from '@/shared/db/client';
import { getOrderByCode, getOrderProgress } from '@/modules/production';
import { timeline } from '@/modules/traceability';
import { getOrderLots, listLots } from '@/modules/inventory';
import { consumptionVisits, historyRows, safeDecode } from '@/lib/order-history';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { cn } from '@/lib/utils';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: `Device history record ${safeDecode(code) ?? ''}`.trim() };
}

const th = 'px-3 py-1.5 text-left font-normal';
const td = 'px-3 py-1.5 align-top';
const STATUS = { ACTIVE: 'In production', COMPLETED: 'Completed', CANCELLED: 'Cancelled' } as const;

/**
 * One printable page with everything that went into an order (docs/RESEARCH.md): product and
 * revision, every step with who and when, inspection outcomes, material lots with their receipts,
 * and resources used against plan. Paper sign-off, since the app has no e-signatures (ADR-7).
 */
export default async function DeviceHistoryRecordPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const db = getDb();
  const now = new Date();
  const decoded = safeDecode(code);
  const order = decoded === null ? null : getOrderByCode(db, decoded, now);
  if (!order) notFound();

  const events = timeline(db, order.id);
  const history = historyRows(events);
  const route = getOrderProgress(db, order.id).map((p) => p.step);
  const lots = getOrderLots(db, order.id);
  const receipts = new Map(listLots(db).map((l) => [`${l.resourceId}|${l.lot}`, l.receiptCodes]));
  const totals = new Map<number, { name: string; unit: string; planned: number; actual: number }>();
  for (const v of consumptionVisits(events)) {
    for (const l of v.lines) {
      const t = totals.get(l.resourceId) ?? { name: l.resourceName, unit: l.unit, planned: 0, actual: 0 };
      t.planned += l.planned;
      t.actual += l.actual;
      totals.set(l.resourceId, t);
    }
  }
  const facts: [string, string][] = [
    ['Order', order.code],
    ['Product', `${order.product} · revision ${order.productRevision}`],
    ['Customer', order.customer?.name ?? '–'],
    [deviceTitle(order), order.deviceIds.join(', ') || 'Assigned when finished'],
    ['Case', order.caseRef.trim() || '–'],
    ['Quantity', String(order.quantity)],
    ['Status', STATUS[order.status]],
    ['Created', events[0] ? formatDateTime(events[0].at) : '–'],
    ['Due', formatDate(order.dueDate)],
    ['Expires', order.expiresOn ? `${formatDate(order.expiresOn)}${order.expired ? ' (expired)' : ''}`
      : order.shelfLife ? `${periodText(order.shelfLife.amount, order.shelfLife.unit)} after finishing` : 'No expiry date'],
    ['Record printed', formatDateTime(now.toISOString())],
  ];

  return (
    <article className="grid gap-6 print:gap-4 print:text-[9.5pt]">
      <Link href={`/orders/${encodeURIComponent(order.code)}`}
        className="inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground print:hidden">
        <ChevronLeft aria-hidden className="size-3.5" />Back to {order.code}
      </Link>
      <PageHeader title={`Device history record · ${order.code}`}
        description="Everything that went into this order: steps, people, machines, inspections and material lots."
        actions={<PrintButton />} />

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4 print:grid-cols-4">
        {facts.map(([k, v]) => (
          <div key={k} className="bg-card px-3 py-2">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="mt-0.5 font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <Section id="route" title={`Route (product revision ${order.productRevision})`}>
        <table aria-label="Route" className="w-full text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr><th scope="col" className={th}>#</th><th scope="col" className={th}>Operation</th><th scope="col" className={th}>Instructions</th></tr>
          </thead>
          <tbody>
            {route.map((s) => (
              <tr key={s.id} className="border-b border-border last:border-0">
                <td className={cn(td, 'tabular-nums text-muted-foreground')}>{s.sequence}</td>
                <td className={cn(td, 'font-medium whitespace-nowrap')}>{s.name}</td>
                <td className={cn(td, 'text-muted-foreground')}>{s.instructions.trim() || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section id="history" title="Production history">
        <table aria-label="Production history" className="w-full text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr><th scope="col" className={th}>When</th><th scope="col" className={th}>What</th>
              <th scope="col" className={th}>Done by</th><th scope="col" className={th}>Machine</th>
              <th scope="col" className={th}>Recorded by</th></tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.id} className="border-b border-border last:border-0">
                <td className={cn(td, 'whitespace-nowrap tabular-nums')}><time dateTime={h.at}>{formatDateTime(h.at)}</time></td>
                <td className={td}>{h.text}</td>
                <td className={cn(td, 'whitespace-nowrap')}>{h.doneBy ?? '–'}</td>
                <td className={cn(td, 'whitespace-nowrap font-mono text-[0.8125rem]')}>{h.machine ?? '–'}</td>
                <td className={cn(td, 'whitespace-nowrap text-muted-foreground')}>{h.recordedBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section id="lots" title="Material lots">
        {lots.length === 0 ? <p className="px-3 py-2 text-muted-foreground">No material used yet.</p> : (
          <table aria-label="Material lots" className="w-full text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>Material</th><th scope="col" className={th}>Lot</th>
                <th scope="col" className={th}>Receipt</th><th scope="col" className={cn(th, 'text-right')}>Used</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((l) => (
                <tr key={`${l.resourceId}|${l.lot}`} className="border-b border-border last:border-0">
                  <td className={td}>{l.resourceName}</td>
                  <td className={cn(td, 'font-mono text-[0.8125rem]')}>
                    {l.lot === null ? 'Not recorded' : l.lot || 'No lot'}{l.onHold && ' (on hold)'}
                  </td>
                  <td className={td}>{(l.lot === null ? [] : receipts.get(`${l.resourceId}|${l.lot}`) ?? []).join(', ') || '–'}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatQty(l.quantity, l.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section id="resources" title="Resources used, against plan">
        {totals.size === 0 ? <p className="px-3 py-2 text-muted-foreground">Nothing recorded yet.</p> : (
          <table aria-label="Resources used" className="w-full text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>Resource</th>
                <th scope="col" className={cn(th, 'text-right')}>Planned</th>
                <th scope="col" className={cn(th, 'text-right')}>Actual</th>
              </tr>
            </thead>
            <tbody>
              {[...totals].map(([id, t]) => (
                <tr key={id} className="border-b border-border last:border-0">
                  <td className={td}>{t.name}</td>
                  <td className={cn(td, 'text-right tabular-nums text-muted-foreground')}>{formatQty(roundQty(t.planned), t.unit)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatQty(roundQty(t.actual), t.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <section aria-label="Sign-off" className="grid grid-cols-1 gap-6 pt-2 sm:grid-cols-2 print:grid-cols-2 print:break-inside-avoid">
        {['Reviewed by (production)', 'Released by (quality)'].map((who) => (
          <div key={who} className="grid gap-6">
            <span className="text-[0.8125rem] text-muted-foreground">{who}</span>
            <span className="border-b border-foreground/40" aria-hidden />
            <span className="text-[0.8125rem] text-muted-foreground">Name, signature and date</span>
          </div>
        ))}
      </section>
    </article>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="grid gap-2 print:break-inside-avoid">
      <h2 id={`${id}-h`} className="text-base font-semibold">{title}</h2>
      <div role="region" aria-label={`${title} table`} tabIndex={0}
        className="overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {children}
      </div>
    </section>
  );
}
