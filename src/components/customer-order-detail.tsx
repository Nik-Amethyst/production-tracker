import Link from 'next/link';
import { ArrowUp, ChevronLeft, PackageCheck, Truck } from 'lucide-react';
import { ShipButton } from '@/components/ship-button';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { MaterialShortBadge } from '@/components/material-short-badge';
import { readyToShip, type CustomerOrderView } from '@/modules/production';
import { formatDate, formatDateTime } from '@/shared/format';
import { cn } from '@/lib/utils';

const th = 'px-3 py-2 text-left font-normal';

/**
 * A customer order on the staff side (ADR-49): the order the customer placed, made by one item
 * order per product. It ships when every item is finished; until then it shows what each item is
 * doing and where it is.
 */
export function CustomerOrderDetail({ group }: { group: CustomerOrderView }) {
  const live = group.items.filter((o) => o.status !== 'CANCELLED');
  const ready = readyToShip(group);
  const customer = group.items[0]?.customer?.name;
  const urgent = group.items.some((o) => o.priority === 'URGENT');
  return (
    <>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-3.5" />All orders
      </Link>
      <PageHeader
        title={group.code}
        description={(
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge status={group.status} />
            {customer && <><span>{customer}</span><span aria-hidden>·</span></>}
            {group.caseRef.trim() !== '' && <><span>Case {group.caseRef}</span><span aria-hidden>·</span></>}
            <span className={cn(group.late && 'text-late')}>Due {formatDate(group.dueDate)}{group.late && ' · Late'}</span>
            {urgent && <><span aria-hidden>·</span><span className="inline-flex items-center gap-1 font-medium"><ArrowUp aria-hidden className="size-3.5" />Urgent</span></>}
          </span>
        )}
        actions={ready ? <ShipButton code={group.code} items={live.length} /> : undefined}
      />
      <div className="grid max-w-4xl gap-6">
        <p data-testid="ship-status" className={cn('flex items-center gap-2 rounded-lg border px-4 py-3',
          ready || group.shipped ? 'border-primary/40 bg-primary/5 font-medium' : 'border-border bg-card')}>
          {ready && <PackageCheck aria-hidden className="size-4" />}
          {group.shipped && <Truck aria-hidden className="size-4" />}
          {group.shipped
            ? `Shipped ${formatDateTime(group.shipped.at)}${group.shipped.by ? ` by ${group.shipped.by}` : ''}${group.shipped.reference ? ` · ${group.shipped.reference}` : ''}`
            : ready ? 'Ready to ship: every item is finished and in Finished Good Stock.'
            : group.status === 'CANCELLED' ? 'Cancelled: every item was cancelled.'
            : `${group.finished} of ${live.length} items finished. It ships when all of them are.`}
        </p>
        <section aria-labelledby="items-h" className="grid gap-2">
          <h2 id="items-h" className="text-base font-semibold">Items</h2>
          <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
            <table aria-label="Items" className="w-full min-w-[44rem] text-sm">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className={th}>Order</th>
                  <th scope="col" className={th}>Product</th>
                  <th scope="col" className={th}>Step</th>
                  <th scope="col" className={th}>Location</th>
                  <th scope="col" className={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {group.items.map((o) => (
                  <tr key={o.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2.5">
                      <Link href={`/orders/${encodeURIComponent(o.code)}`} className="font-medium underline-offset-3 hover:underline">{o.code}</Link>
                    </td>
                    <td className="px-3 py-2.5">{o.product} × {o.quantity}</td>
                    <td className="px-3 py-2.5">{o.stepName ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-2.5">{o.location}</td>
                    <td className="px-3 py-2.5">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={o.status} />
                        {o.shortages.length > 0 && <MaterialShortBadge />}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
