import Link from 'next/link';
import { deviceTitle } from '@/lib/device-ids';
import { notFound } from 'next/navigation';
import { ChevronLeft, RotateCw } from 'lucide-react';
import { getDb, type Db } from '@/shared/db/client';
import { getCustomerOrder, getOrderByCode, getOrderProgress, getOrderRoute, type CustomerOrderView, type OrderCard } from '@/modules/production';
import { listResources } from '@/modules/inventory';
import { timeline } from '@/modules/traceability';
import { consumptionVisits, historyRows, safeDecode } from '@/lib/order-history';
import { requireCustomer } from '@/lib/session';
import { OrderStepper } from '@/components/order-stepper';
import { HealthBadge } from '@/components/portal/health-badge';
import { StepPips, stepsDone, whereText } from '@/components/portal/item-progress';
import { itemHealth, orderHealth } from '@/lib/order-health';
import { caseLabel } from '@/lib/portal-orders';
import { buttonVariants } from '@/components/ui/button';
import { ApprovalPanel } from '@/components/approval-panel';
import { ExpiryText } from '@/components/expiry-text';
import { Section } from '@/components/work/section';
import { periodText } from '@/shared/dates';
import { formatDate, formatDateTime, formatQty } from '@/shared/format';
import { roundQty } from '@/shared/qty';
import { cn } from '@/lib/utils';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: safeDecode(code) ?? 'Order not found' };
}

/**
 * One of the customer's orders (ADR-38): where it is, and what it has used so far against the plan
 * for the whole order (the brief's "observe resource consumption"). Another customer's order is a
 * 404, the same as one that does not exist, so codes reveal nothing. Staff names are not shown.
 */
export default async function PortalOrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const user = await requireCustomer();
  const db = getDb();
  const decoded = safeDecode(code);
  // A CO- code is a whole customer order (ADR-41); anything else one item (a production order).
  const group = decoded === null ? null : getCustomerOrder(db, decoded, new Date());
  if (group) {
    if (group.customerId !== user.customerId) notFound();
    return <CustomerOrderPage group={group} />;
  }
  const order = decoded === null ? null : getOrderByCode(db, decoded, new Date());
  if (!order || order.customer?.id !== user.customerId || order.parent !== null) notFound();

  const progress = getOrderProgress(db, order.id);
  const events = timeline(db, order.id);

  const resources = resourceUse(db, [order]);

  const health = itemHealth(order);
  const late = order.status === 'ACTIVE' && order.late;
  const where = order.status === 'ACTIVE' && order.stepName
    ? order.stage === 'APPROVAL' ? `Waiting for your approval of ${order.stepName}`
      : `${order.stage === 'IN_PROGRESS' ? 'In progress at' : 'Waiting for'} ${order.stepName}`
    : order.status === 'COMPLETED' ? 'Finished' : 'Cancelled';
  const done = stepsDone(order);

  return (
    <div className="grid gap-5">
      <TopBar again={order.customerOrder?.code ?? order.code} />

      <header className="grid gap-1.5">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-[-0.01em]">
          <span className="tabular-nums">{order.code}</span>
          <HealthBadge health={health} />
        </h1>
        <p className="text-lg">{order.product} <span className="text-muted-foreground">× {order.quantity}</span></p>
        {order.customerOrder && (
          <p data-testid="part-of">
            Item {order.customerOrder.item} of {order.customerOrder.items} in order{' '}
            <Link href={`/portal/orders/${encodeURIComponent(order.customerOrder.code)}`} className="font-medium text-primary underline-offset-3 hover:underline">
              {order.customerOrder.code}
            </Link>
          </p>
        )}
        <p className="flex flex-wrap gap-x-2 text-muted-foreground tabular-nums">
          {order.caseRef.trim() !== '' && <span>{caseLabel(order.caseRef)} ·</span>}
          <span className={cn(late && 'text-late')}>
            Needed by <time dateTime={order.dueDate}>{formatDate(order.dueDate)}</time>{late && <span className="font-medium"> · Late</span>}
          </span>
        </p>
      </header>

      {order.status === 'ACTIVE' && order.stage === 'APPROVAL' && order.operation && (
        <ApprovalPanel order={{ id: order.id, code: order.code, version: order.version }} stepName={order.operation.name} mode="customer" />
      )}

      {/* The answer to "where is it?" first (ADR-42): the step, how far along, and the route at a glance. */}
      <div className="grid gap-2 rounded-lg border border-foreground/30 bg-card px-4 py-3">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span data-testid="portal-where" className="font-medium">{where}</span>
          {order.status === 'ACTIVE' && order.route.length > 0 && (
            <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
              {order.stage === 'APPROVAL' ? `${done} of ${order.route.length} steps done` : `Step ${done + 1} of ${order.route.length}`}
            </span>
          )}
        </p>
        <StepPips order={order} />
      </div>

      {(order.deviceIds.length > 0 || order.expiresOn || order.shelfLife) && (
        <Section id="device" title={deviceTitle(order)}>
          {order.deviceIds.length > 0 ? (
            <p data-testid="device-ids" className="font-mono">{order.deviceIds.join(', ')}</p>
          ) : (
            <p className="text-muted-foreground">Given when the order is finished.</p>
          )}
          {order.expiresOn ? (
            <p className="mt-1">Expires <ExpiryText expiresOn={order.expiresOn} expired={order.expired} /></p>
          ) : order.shelfLife && order.status === 'ACTIVE' && (
            <p className="mt-1 text-muted-foreground">Expires {periodText(order.shelfLife.amount, order.shelfLife.unit)} after finishing.</p>
          )}
        </Section>
      )}

      <Section id="progress" title="Progress">
        <OrderStepper progress={progress} status={order.status} />
      </Section>

      <Resources resources={resources} note="Used so far, against the plan for this item: materials and machine time." />

      <Section id="history" title="History" note="Newest first.">
        <ol aria-label="History" className="grid divide-y divide-border">
          {historyRows(events).slice().reverse().map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
              {/* Stock levels are internal: a customer sees "Created", not "Created while short of material". */}
              <span>{r.text === 'Created while short of material' ? 'Created' : r.text}</span>
              <time dateTime={r.at} className="text-[0.8125rem] text-muted-foreground tabular-nums">{formatDateTime(r.at)}</time>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

type ResourceUse = { name: string; unit: string; kind: string; planned: number; used: number };

/**
 * Planned: every operation's recipe on each order's own route, times its quantity. Used: what each
 * completed step (and failed inspection) recorded. Summed over the given orders.
 */
function resourceUse(db: Db, orders: OrderCard[]): ResourceUse[] {
  const names = new Map(listResources(db, { includeArchived: true }).map((r) => [r.id, r]));
  const rows = new Map<number, ResourceUse>();
  const row = (id: number) => {
    const r = names.get(id);
    const e = rows.get(id) ?? { name: r?.name ?? '?', unit: r?.unit ?? '', kind: r?.kind ?? 'MATERIAL', planned: 0, used: 0 };
    rows.set(id, e);
    return e;
  };
  for (const o of orders) {
    for (const step of getOrderRoute(db, o.id)) for (const l of step.recipe) row(l.resourceId).planned += l.quantityPerUnit * o.quantity;
    for (const v of consumptionVisits(timeline(db, o.id))) for (const l of v.lines) row(l.resourceId).used += l.actual;
  }
  return [...rows.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

function Resources({ resources, note }: { resources: ResourceUse[]; note: string }) {
  return (
    <Section id="resources" title="Resources" note={note}>
      <ul aria-label="Resources" className="grid gap-3">
        {resources.map((r) => {
          const planned = roundQty(r.planned);
          const used = roundQty(r.used);
          const scale = Math.max(planned, used, Number.EPSILON);
          return (
            <li key={r.name} className="grid gap-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{r.name}</span>
                <span className="tabular-nums">
                  <span className="font-semibold">{formatQty(used, r.unit)}</span>
                  <span className="text-muted-foreground"> of {formatQty(planned, r.unit)}</span>
                </span>
              </span>
              <span aria-hidden className="h-2 overflow-hidden rounded-full bg-foreground/10">
                <span className="block h-full rounded-full bg-foreground/60" style={{ width: `${Math.round((used / scale) * 100)}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** A whole customer order (ADR-41): each item with where it is, and the resources of all items. */
function CustomerOrderPage({ group }: { group: CustomerOrderView }) {
  const health = group.shipped ? 'SHIPPED' : orderHealth(group.items);
  const late = group.status === 'ACTIVE' && group.late;
  return (
    <div className="grid gap-5">
      <TopBar again={group.code} />
      <header className="grid gap-1.5">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-[-0.01em]">
          <span className="tabular-nums">{group.code}</span>
          <HealthBadge health={health} />
        </h1>
        <p className="text-lg">
          {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
          <span className="text-muted-foreground"> · {group.finished} finished</span>
        </p>
        {group.shipped && (
          <p data-testid="shipped" className="font-medium">
            Shipped <time dateTime={group.shipped.at}>{formatDateTime(group.shipped.at)}</time>
            {group.shipped.reference && <span className="font-normal text-muted-foreground"> · {group.shipped.reference}</span>}
          </p>
        )}
        <p className="flex flex-wrap gap-x-2 text-muted-foreground tabular-nums">
          {group.caseRef.trim() !== '' && <span>{caseLabel(group.caseRef)} ·</span>}
          <span className={cn(late && 'text-late')}>
            Needed by <time dateTime={group.dueDate}>{formatDate(group.dueDate)}</time>{late && <span className="font-medium"> · Late</span>}
          </span>
        </p>
      </header>

      {/* ADR-43: approve each item's design here, without opening the items one by one. */}
      {group.items.filter((o) => o.status === 'ACTIVE' && o.stage === 'APPROVAL' && o.operation).map((o) => (
        <ApprovalPanel key={o.id} order={{ id: o.id, code: o.code, version: o.version }} stepName={o.operation!.name} mode="customer"
          item={`Item ${o.customerOrder?.item ?? ''} · ${o.product} × ${o.quantity}`} />
      ))}

      <Section id="items" title="Items" note="Each item is made on its own and moves through its own steps. Open one to see its progress.">
        <ol aria-label="Items" className="grid divide-y divide-border">
          {group.items.map((o) => (
            <li key={o.id}>
              <Link href={`/portal/orders/${encodeURIComponent(o.code)}`}
                className="grid gap-1.5 py-3 outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/30">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{o.customerOrder?.item}. {o.product} <span className="font-normal text-muted-foreground">× {o.quantity}</span></span>
                  <span className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground tabular-nums">
                    {itemHealth(o) !== health && <HealthBadge health={itemHealth(o)} />}{o.code}
                  </span>
                </span>
                <StepPips order={o} />
                <span className="text-[0.8125rem]">
                  {o.status === 'COMPLETED'
                    ? <>Finished{o.deviceIds.length > 0 && <> · <span className="font-mono">{o.deviceIds.join(', ')}</span></>}</>
                    : whereText(o)}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </Section>

      <Resources resources={resourceUse(getDb(), group.items)} note="Used so far by all items, against the plan for the whole order." />
    </div>
  );
}

/** Back to the list, and "Order again": a new order with the same items, to check before placing (ADR-42). */
function TopBar({ again }: { again: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link href="/portal/orders" className="inline-flex min-h-9 w-fit items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-4" />All orders
      </Link>
      <Link href={`/portal/orders/new?again=${encodeURIComponent(again)}`} className={buttonVariants({ variant: 'outline' })}>
        <RotateCw aria-hidden />Order again
      </Link>
    </div>
  );
}
