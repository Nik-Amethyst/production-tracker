import { getDb } from '@/shared/db/client';
import { listProducts } from '@/modules/catalog';
import { MAX_ITEMS, getCustomerOrder, getOrderByCode, type OrderCard } from '@/modules/production';
import { requireCustomer } from '@/lib/session';
import { localYmd } from '@/shared/dates';
import { PortalOrderForm } from '@/components/portal/portal-order-form';

export const metadata = { title: 'New order' };

/**
 * A customer orders one or more items for their own organisation (ADR-38, ADR-41); the brief's
 * "create orders". `?again=CO-…` or `?again=ORD-…` starts from one of their own orders (ADR-42):
 * the same items, minus products no longer offered; date and case are chosen afresh.
 */
export default async function PortalNewOrderPage({ searchParams }: { searchParams: Promise<{ again?: string | string[] }> }) {
  const user = await requireCustomer();
  const db = getDb();
  const products = listProducts(db).filter((p) => p.orderable).map(({ id, name }) => ({ id, name }));
  const now = new Date();
  const againCode = [(await searchParams).again].flat()[0];
  // Only the customer's own orders; anyone else's code is ignored, the same as one that does not exist.
  let source: OrderCard[] | null = null;
  if (againCode !== undefined) {
    const group = getCustomerOrder(db, againCode, now);
    const single = group ? null : getOrderByCode(db, againCode, now);
    source = group?.customerId === user.customerId ? group.items
      : single?.customer?.id === user.customerId && single.parent === null ? [single] : null;
  }
  const offered = new Set(products.map((p) => p.id));
  const initial = (source ?? []).filter((o) => offered.has(o.productId)).slice(0, MAX_ITEMS)
    .map((o) => ({ productId: String(o.productId), quantity: String(o.quantity) }));
  const dropped = (source ?? []).length - initial.length;
  const inTwoWeeks = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14);
  return (
    <div className="grid max-w-xl gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">New order</h1>
        <p className="mt-1 text-muted-foreground">
          Add one or more items. Each goes straight to production, and you can follow every item step by step.
        </p>
      </div>
      {source !== null && source.length > 0 && (
        <p data-testid="order-again" className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
          Same items as {againCode}. Check them, choose when you need them, and place the order.
          {dropped > 0 && ` ${dropped === 1 ? 'One product is' : `${dropped} products are`} no longer offered and ${dropped === 1 ? 'was' : 'were'} left out.`}
        </p>
      )}
      <PortalOrderForm products={products} today={localYmd(now)} defaultDue={localYmd(inTwoWeeks)} maxItems={MAX_ITEMS}
        initialItems={initial.length > 0 ? initial : undefined} />
    </div>
  );
}
