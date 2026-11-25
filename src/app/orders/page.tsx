import Link from 'next/link';
import { ArrowUp, RotateCcw } from 'lucide-react';
import { PageHeader } from '@/components/page-header';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { getDb } from '@/shared/db/client';
import { listOrders } from '@/modules/production';
import { formatDate } from '@/shared/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Orders' };

const th = 'px-3 py-2 text-left font-normal';

export default function OrdersPage() {
  const orders = listOrders(getDb(), {}, new Date());
  return (
    <>
      <PageHeader title="Orders" description="All orders, newest first." />
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={th}>Order</th>
              <th scope="col" className={th}>Product</th>
              <th scope="col" className={th}>Step</th>
              <th scope="col" className={th}>Stage</th>
              <th scope="col" className={th}>Priority</th>
              <th scope="col" className={th}>Due date</th>
              <th scope="col" className={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const due = o.late ? 'late' : o.atRisk ? 'risk' : null;
              return (
                <tr key={o.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2.5">
                    <Link href={`/orders/${o.code}`} className="rounded-sm font-medium underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                      {o.code}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5">{o.product}</td>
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
                    {o.stage === 'IN_PROGRESS' ? 'In progress' : o.stage === 'WAITING' ? 'Waiting' : '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {o.priority === 'URGENT'
                      ? <span className="inline-flex items-center gap-1 font-medium"><ArrowUp aria-hidden className="size-3.5" />Urgent</span>
                      : <span className="text-muted-foreground">Normal</span>}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className={cn(due === 'late' && 'text-late', due === 'risk' && 'text-risk')}>
                      <time dateTime={o.dueDate}>{formatDate(o.dueDate)}</time>
                      {due && <span className="ml-1.5 font-medium">{due === 'late' ? 'Late' : 'At risk'}</span>}
                    </span>
                  </td>
                  <td className="px-3 py-2.5"><StatusBadge status={o.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
