import { getDb } from '@/shared/db/client';
import { getBoard, type OrderCard } from '@/modules/production';
import { requireCustomer } from '@/lib/session';
import { PageHeader } from '@/components/page-header';
import { OrderCardView } from '@/components/order-card';
import { forCustomer } from '@/lib/portal-orders';

export const metadata = { title: 'Production board' };

/**
 * The first app's production board for one customer (ADR-40): every step as a column with only
 * their orders, waiting or in progress. Read-only: the factory starts and completes steps.
 */
export default async function PortalBoardPage() {
  const user = await requireCustomer();
  const mine = (o: OrderCard) => o.customer?.id === user.customerId && o.parent === null;
  const columns = getBoard(getDb(), new Date()).map((c) => ({
    step: c.step, inProgress: c.inProgress.filter(mine), waiting: c.waiting.filter(mine), approval: c.approval.filter(mine),
  }));
  return (
    <>
      <PageHeader title="Production board" description="Each of your orders at its current step. The factory moves them along." />
      <div data-wide className="relative -mx-4 overflow-x-auto px-4 pb-4 md:-mx-8 md:px-8">
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(13.5rem, 1fr))` }}>
          {columns.map((c) => {
            const id = `col-${c.step.code}`;
            return (
              <section key={c.step.id} aria-labelledby={id} className="flex flex-col gap-3 rounded-lg bg-muted/60 p-2.5">
                <h2 id={id} className="flex items-baseline justify-between gap-2 px-0.5 pt-0.5 font-semibold leading-tight">
                  <span>{c.step.name}</span>{' '}
                  <span className="text-[0.8125rem] font-medium tabular-nums text-muted-foreground">{c.inProgress.length + c.waiting.length + c.approval.length}</span>
                </h2>
                <Group label="In progress" orders={c.inProgress} />
                <Group label="Waiting" orders={c.waiting} />
                {c.approval.length > 0 && <Group label="Waiting for your approval" orders={c.approval} />}
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}

function Group({ label, orders }: { label: string; orders: OrderCard[] }) {
  return (
    <div className="grid gap-2">
      <h3 className="flex items-baseline justify-between px-0.5 text-xs text-muted-foreground">
        <span>{label}</span><span className="tabular-nums">{orders.length}</span>
      </h3>
      {orders.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-[0.8125rem] text-muted-foreground">None</p>
      ) : (
        <ul aria-label={label} className="grid gap-2">
          {orders.map((o) => (
            <li key={o.id}>
              <OrderCardView order={forCustomer(o)} href={`/portal/orders/${encodeURIComponent(o.code)}`} customerView
                resources={[]} labour={[]} machines={[]} atCapacity={false} inProgressCount={0} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
