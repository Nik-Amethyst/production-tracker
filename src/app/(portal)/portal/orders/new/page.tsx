import { getDb } from '@/shared/db/client';
import { listProducts } from '@/modules/catalog';
import { requireCustomer } from '@/lib/session';
import { localYmd } from '@/shared/dates';
import { PortalOrderForm } from '@/components/portal/portal-order-form';

export const metadata = { title: 'New order' };

/** A customer orders for their own organisation (ADR-38); the brief's "create orders". */
export default async function PortalNewOrderPage() {
  await requireCustomer();
  const products = listProducts(getDb()).filter((p) => p.orderable).map(({ id, name }) => ({ id, name }));
  const now = new Date();
  const inTwoWeeks = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14);
  return (
    <div className="grid max-w-xl gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">New order</h1>
        <p className="mt-1 text-muted-foreground">
          It goes straight to production. You can follow it step by step under My orders.
        </p>
      </div>
      <PortalOrderForm products={products} today={localYmd(now)} defaultDue={localYmd(inTwoWeeks)} />
    </div>
  );
}
