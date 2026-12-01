import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { ReceiptEditor, type MaterialOption } from '@/components/receipts/receipt-editor';
import { ReceiptStatusBadge } from '@/components/receipts/receipt-status-badge';
import { LotLink } from '@/components/lot-link';
import { getDb } from '@/shared/db/client';
import { convertibleUoms, listResources } from '@/modules/inventory';
import { getReceiptByCode } from '@/modules/purchasing';
import { safeDecode } from '@/lib/order-history';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { cn } from '@/lib/utils';
import { requireStaff } from '@/lib/session';
import { can } from '@/modules/identity';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: safeDecode(code) ?? 'Receipt not found' };
}

const th = 'px-3 py-2 text-left font-normal';

export default async function ReceiptPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const db = getDb();
  const decoded = safeDecode(code);
  const r = decoded === null ? null : getReceiptByCode(db, decoded);
  if (!r) notFound();

  let editor = null;
  // Without receipts.manage a draft shows read-only, like a posted receipt (ADR-30).
  if (r.status === 'DRAFT' && can((await requireStaff()).role, 'receipts.manage')) {
    // Active materials, plus any archived one the draft already uses (so it shows; saving says why it is refused).
    const used = new Set(r.lines.map((l) => l.resourceId));
    const materials: MaterialOption[] = listResources(db, { includeArchived: true }).filter((m) => m.kind === 'MATERIAL' || m.kind === 'PRODUCT')
      .filter((m) => m.active || used.has(m.id))
      .map((m) => ({
        id: m.id, label: m.active ? m.name : `${m.name} (archived)`, unit: m.unit, uomId: m.uomId,
        uoms: convertibleUoms(db, m.id).map((u) => ({ id: u.id, code: u.code })), hasExpiry: m.hasExpiry, hasLot: m.hasLot, hasSerial: m.hasSerial,
      }));
    editor = (
      <ReceiptEditor key={r.version} id={r.id} code={r.code} version={r.version} materials={materials}
        initial={{
          supplier: r.supplier, supplierRef: r.supplierRef, receivedDate: r.receivedDate, note: r.note,
          lines: r.lines.map((l) => ({ resourceId: l.resourceId, quantity: l.quantity, uomId: l.uomId, lot: l.lot, expiresOn: l.expiresOn, serials: l.serials })),
        }} />
    );
  }

  const facts: [string, string][] = [
    ['Supplier', r.supplier],
    ['Supplier reference', r.supplierRef || '–'],
    ['Date received', formatDate(r.receivedDate)],
    ...(r.status === 'POSTED' ? [['Posted by', r.postedBy?.trim() || 'Unknown'], ['Posted at', r.postedAt ? formatDateTime(r.postedAt) : '–']] as [string, string][] : []),
  ];

  return (
    <>
      <Link href="/receipts" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />Receipts
      </Link>
      <PageHeader
        title={r.code}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <ReceiptStatusBadge status={r.status} />
            <span>{r.supplier}</span>
          </span>
        }
      />
      {editor ?? (
        <div className="grid max-w-4xl gap-8">
          <section aria-labelledby="details-h" className="grid gap-3">
            <h2 id="details-h" className="text-base font-semibold">Details</h2>
            <dl className={cn('grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border', facts.length === 5 ? 'sm:grid-cols-5' : 'sm:grid-cols-3')}>
              {facts.map(([k, v]) => (
                <div key={k} className="bg-card px-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="mt-0.5 font-medium">{v}</dd>
                </div>
              ))}
            </dl>
            {r.note && <p className="text-muted-foreground">{r.note}</p>}
          </section>
          <section aria-labelledby="lines-h" className="grid gap-3">
            <h2 id="lines-h" className="text-base font-semibold">Lines</h2>
            <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
              <table aria-label="Receipt lines" className="w-full min-w-[40rem] text-sm tabular-nums">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className={th}>Material</th>
                    <th scope="col" className={cn(th, 'text-right')}>Quantity</th>
                    <th scope="col" className={th}>Lot</th>
                    <th scope="col" className={th}>Expiry date</th>
                    <th scope="col" className={cn(th, 'text-right')}>{r.status === 'POSTED' ? 'Added to stock' : 'Would add to stock'}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.lines.map((l) => (
                    <tr key={l.id} className="border-b border-border last:border-0">
                      <th scope="row" className="px-3 py-2.5 text-left font-normal">
                        <Link href={`/resources/${encodeURIComponent(l.materialCode)}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">{l.materialName}</Link>
                      </th>
                      <td className="px-3 py-2.5 text-right">{formatQty(l.quantity, l.unit)}</td>
                      <td className="px-3 py-2.5">{r.status === 'POSTED' ? <LotLink lot={l.lot} /> : l.lot || <span className="text-muted-foreground">–</span>}</td>
                      <td className="px-3 py-2.5 tabular-nums">{l.expiresOn ? formatDate(l.expiresOn) : <span className="text-muted-foreground">–</span>}</td>
                      <td className="px-3 py-2.5 text-right">
                        {l.stockQuantity === null ? <span className="text-muted-foreground">–</span> : formatQty(l.stockQuantity, l.stockUnit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
