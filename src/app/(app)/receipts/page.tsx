import Link from 'next/link';
import { Plus } from 'lucide-react';
import { IfCan } from '@/components/permissions';
import { PageHeader } from '@/components/page-header';
import { ReceiptStatusBadge } from '@/components/receipts/receipt-status-badge';
import { buttonVariants } from '@/components/ui/button';
import { getDb } from '@/shared/db/client';
import { listReceipts, type ReceiptStatus } from '@/modules/purchasing';
import { formatQty, formatDate } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Receipts' };

const th = 'px-3 py-2 text-left font-normal';
const FILTERS = [
  { label: 'All', status: undefined },
  { label: 'Draft', status: 'DRAFT' },
  { label: 'Posted', status: 'POSTED' },
  { label: 'Cancelled', status: 'CANCELLED' },
] as const;

type Params = Record<string, string | string[] | undefined>;

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const status: ReceiptStatus | undefined = FILTERS.find((f) => f.status === raw)?.status;
  const receipts = listReceipts(getDb(), { status });
  return (
    <>
      <PageHeader
        title="Receipts"
        description="Stock coming in from suppliers. Posting a draft adds it to stock."
        actions={
          <IfCan permission="receipts.manage">
            <Link href="/receipts/new" className={buttonVariants()}>
              <Plus aria-hidden />New receipt
            </Link>
          </IfCan>
        }
      />
      <nav aria-label="Filter receipts by status" className="mb-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => {
          const current = f.status === status;
          return (
            <Link
              key={f.label}
              href={f.status ? `/receipts?status=${f.status}` : '/receipts'}
              aria-current={current ? 'page' : undefined}
              className={cn(
                'rounded-md border px-2.5 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
                current ? 'border-primary bg-accent font-medium text-accent-foreground' : 'border-input text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {f.label}
            </Link>
          );
        })}
      </nav>
      {receipts.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-muted-foreground">No receipts here yet.</div>
      ) : (
        <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
          <table aria-label="Receipts" className="w-full min-w-[44rem] text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>Receipt</th>
                <th scope="col" className={th}>Supplier</th>
                <th scope="col" className={th}>Received</th>
                <th scope="col" className={cn(th, 'text-right')}>Lines</th>
                <th scope="col" className={th}>Total</th>
                <th scope="col" className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2.5 text-left font-normal">
                    <Link href={`/receipts/${r.code}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">{r.code}</Link>
                  </th>
                  <td className="px-3 py-2.5">{r.supplier}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{formatDate(r.receivedDate)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.lineCount}</td>
                  <td className="px-3 py-2.5 text-muted-foreground tabular-nums">
                    {r.totals.length === 0 ? '–' : r.totals.map((t) => formatQty(t.quantity, t.unit)).join(', ')}
                  </td>
                  <td className="px-3 py-2.5"><ReceiptStatusBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
