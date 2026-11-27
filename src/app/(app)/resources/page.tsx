import Link from 'next/link';
import { IfCan } from '@/components/permissions';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { getConsumptionTotals, listResources } from '@/modules/inventory';
import { formatQty } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Stock' };

const th = 'px-3 py-2 font-normal';
const link = 'rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30';
const KIND: Record<string, string> = { MACHINE: 'Machine', LABOUR: 'Labour', MATERIAL: 'Material' };

export default function ResourcesPage() {
  const db = getDb();
  const all = listResources(db);
  const totals = new Map(getConsumptionTotals(db, new Date()).map((t) => [t.resourceId, t]));
  const materials = all.filter((r) => r.kind === 'MATERIAL');
  const others = all.filter((r) => r.kind !== 'MATERIAL');
  return (
    <>
      <PageHeader title="Stock" description="Materials on hand, and the machines and people the steps consume." />
      <div className="grid gap-8">
        <section aria-labelledby="materials-h" className="grid gap-3">
          <h2 id="materials-h" className="text-base font-semibold">Materials</h2>
          <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
            <table aria-labelledby="materials-h" className="w-full min-w-[48rem] text-sm tabular-nums">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className={cn(th, 'text-left')}>Name</th>
                  <th scope="col" className={cn(th, 'text-right')}>On hand</th>
                  <th scope="col" className={cn(th, 'text-right')}>Reserved</th>
                  <th scope="col" className={cn(th, 'text-right')}>Available</th>
                  <th scope="col" className={cn(th, 'text-right')}>Minimum</th>
                  <th scope="col" className={cn(th, 'text-left')}>Status</th>
                  <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {materials.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2.5 text-left font-normal">
                      <Link href={`/resources/${encodeURIComponent(r.code)}`} className={link}>{r.name}</Link>
                    </th>
                    <td className="px-3 py-2.5 text-right">{formatQty(r.onHand, r.unit)}</td>
                    <td className="px-3 py-2.5 text-right text-muted-foreground">{formatQty(r.reserved, r.unit)}</td>
                    <td className={cn('px-3 py-2.5 text-right', r.isLow && 'font-medium text-risk')}>{formatQty(Math.max(0, r.available), r.unit)}</td>
                    <td className="px-3 py-2.5 text-right text-muted-foreground">
                      {r.lowStockThreshold === null ? '–' : formatQty(r.lowStockThreshold, r.unit)}
                    </td>
                    <td className="px-3 py-2.5">
                      {r.isLow
                        ? <Badge variant="outline" className="border-risk/40 text-risk">Low</Badge>
                        : <span className="text-muted-foreground">OK</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <IfCan permission="receipts.manage">
                        <Link href={`/receipts/new?material=${encodeURIComponent(r.code)}`} aria-label={`Receive stock: ${r.name}`} className={link}>Receive stock</Link>
                      </IfCan>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="other-h" className="grid gap-3">
          <h2 id="other-h" className="text-base font-semibold">Machines &amp; labour</h2>
          <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
            <table aria-label="Machines and labour" className="w-full min-w-[40rem] text-sm tabular-nums">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className={cn(th, 'text-left')}>Name</th>
                  <th scope="col" className={cn(th, 'text-left')}>Kind</th>
                  <th scope="col" className={cn(th, 'text-left')}>Unit</th>
                  <th scope="col" className={cn(th, 'text-right')}>Total consumed</th>
                  <th scope="col" className={cn(th, 'text-right')}>Last 14 days</th>
                </tr>
              </thead>
              <tbody>
                {others.map((r) => {
                  const t = totals.get(r.id);
                  return (
                    <tr key={r.id} className="border-b border-border last:border-0">
                      <th scope="row" className="px-3 py-2.5 text-left font-normal">
                        <Link href={`/resources/${encodeURIComponent(r.code)}`} className={link}>{r.name}</Link>
                      </th>
                      <td className="px-3 py-2.5">{KIND[r.kind]}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{r.unit}</td>
                      <td className="px-3 py-2.5 text-right">{formatQty(t?.total ?? 0, r.unit)}</td>
                      <td className="px-3 py-2.5 text-right text-muted-foreground">{formatQty(t?.last14Days ?? 0, r.unit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
