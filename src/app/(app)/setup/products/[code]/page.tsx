import Link from 'next/link';
import { trackingText } from '@/lib/device-ids';
import { periodText } from '@/shared/dates';
import { notFound } from 'next/navigation';
import { ChevronLeft, Pencil } from 'lucide-react';
import { IfCan } from '@/components/permissions';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { getDb } from '@/shared/db/client';
import { getProductByCode } from '@/modules/catalog';
import { formatQty } from '@/shared/format';
import { safeDecode } from '@/lib/order-history';
import { EditProductDialog } from '@/components/products/product-dialog';
import { cn } from '@/lib/utils';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: safeDecode(code) ?? 'Product not found' };
}

export default async function ProductDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const decoded = safeDecode(code);
  const p = decoded === null ? null : getProductByCode(getDb(), decoded);
  if (!p) notFound();
  const href = `/setup/products/${encodeURIComponent(p.code)}`;
  return (
    <>
      <Link href="/setup/products" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />All products
      </Link>
      <PageHeader title={p.name}
        description={
          <>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono text-[0.8125rem]">{p.code}</span>
              <span data-testid="product-revision">{p.revision === 0 ? 'No definition yet' : `Revision ${p.revision}`}</span>
              <span data-testid="tracking">{trackingText(p)}</span>
              <span data-testid="shelf-life">{p.shelfLife ? `Expires ${periodText(p.shelfLife.amount, p.shelfLife.unit)} after finishing` : 'No expiry date'}</span>
              {!p.active && <Badge variant="outline">Archived</Badge>}
              {p.orderable
                ? <Badge variant="secondary">Orderable</Badge>
                : <Badge variant="outline">Not orderable: {p.reason}</Badge>}
            </span>
            {p.description && <span className="mt-1 block">{p.description}</span>}
          </>
        }
        actions={
          <>
            <EditProductDialog product={p} />
            <IfCan permission="setup.manage">
              <Link href={`${href}/edit`} className={buttonVariants()}><Pencil aria-hidden />Edit definition</Link>
            </IfCan>
          </>
        } />

      <section aria-labelledby="bom-h" className="mb-8 grid max-w-4xl gap-3">
        <h2 id="bom-h" className="text-base font-semibold">BOM</h2>
        {p.bom.length === 0 ? (
          <p className="text-muted-foreground">No materials yet. Edit the definition to add some.</p>
        ) : (
          <ul aria-label="Bill of materials" className="grid rounded-lg border border-border bg-card">
            {p.bom.map((b) => {
              const op = p.operations.find((o) => o.sequence === b.operationSeq);
              return (
                <li key={`${b.operationSeq}-${b.resourceId}`} className="grid grid-cols-[6rem_1fr] items-baseline gap-x-3 border-b border-border px-4 py-2.5 last:border-0 sm:grid-cols-[6rem_1fr_auto]">
                  <span className="text-right font-medium tabular-nums">{formatQty(b.quantityPerUnit, b.unit)}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    {b.name}
                    {b.kind === 'PRODUCT' && <Badge variant="secondary">Made in-house</Badge>}
                    {!b.active && <Badge variant="outline">Archived</Badge>}
                  </span>
                  <span className="col-start-2 text-[0.8125rem] text-muted-foreground sm:col-start-auto">
                    Used at {b.operationSeq}. {op?.stationName ?? 'unknown step'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="sop-h" className="grid max-w-4xl gap-3">
        <h2 id="sop-h" className="text-base font-semibold">SOP</h2>
        {p.operations.length === 0 && <p className="text-muted-foreground">No operations yet. Edit the definition to add some.</p>}
        <ol className="grid gap-3">
          {p.operations.map((o) => {
            const equipment = o.resources;
            const materials = p.bom.filter((b) => b.operationSeq === o.sequence);
            return (
              <li key={o.sequence} aria-label={`Operation ${o.sequence}`} className="grid gap-2 rounded-lg border border-border bg-card p-4">
                <h3 className="flex flex-wrap items-center gap-2 font-medium">
                  <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-muted text-sm tabular-nums">{o.sequence}</span>
                  {o.stationName}
                  {!o.stationActive && <Badge variant="outline">Archived</Badge>}
                </h3>
                <p className={cn(!o.instructions && 'text-muted-foreground')}>{o.instructions || 'No instructions.'}</p>
                <dl className="grid gap-1 text-[0.8125rem] sm:grid-cols-[8rem_1fr]">
                  <dt className="text-muted-foreground">Machines</dt>
                  <dd><Lines items={equipment.map((r) => `${r.name}${r.active ? '' : ' (archived)'} ${formatQty(r.quantityPerUnit, r.unit)}`)} /></dd>
                  <dt className="text-muted-foreground">Materials consumed</dt>
                  <dd><Lines items={materials.map((b) => `${b.name}${b.active ? '' : ' (archived)'} ${formatQty(b.quantityPerUnit, b.unit)}`)} /></dd>
                </dl>
              </li>
            );
          })}
        </ol>
        <p className="text-[0.8125rem] text-muted-foreground">Quantities are per unit. Orders copy this route when they are created, so later edits do not change orders already on the line.</p>
      </section>
    </>
  );
}

/** One per line, so a kit's parts read down the page like the SOP. */
function Lines({ items }: { items: string[] }) {
  if (items.length === 0) return <>None</>;
  return <ul className="grid gap-0.5">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>;
}
