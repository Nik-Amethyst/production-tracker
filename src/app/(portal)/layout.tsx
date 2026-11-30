import Link from 'next/link';
import { getDb } from '@/shared/db/client';
import { getCustomer } from '@/modules/customers';
import { requireCustomer } from '@/lib/session';
import { AutoRefresh } from '@/components/auto-refresh';
import { BrandMark } from '@/components/brand-mark';
import { UserMenu } from '@/components/user-menu';
import { PortalNav } from '@/components/portal/portal-nav';

/**
 * The customer portal (ADR-38): a signed-in customer sees only their own organisation's orders.
 * Staff are sent to their app; the staff layouts send customers here.
 */
export default async function PortalLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await requireCustomer();
  const customer = getCustomer(getDb(), user.customerId);
  return (
    <div className="min-h-dvh bg-sidebar/40">
      <header className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto grid max-w-5xl gap-2 px-3 py-2 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <Link href="/portal" className="flex min-w-0 items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
              <BrandMark className="hidden h-4 w-12 shrink-0 text-primary sm:block" />
              <span className="min-w-0 leading-tight">
                <span className="block font-semibold">Customer portal</span>
                <span className="block truncate text-xs text-muted-foreground" data-testid="portal-customer">{customer?.name ?? 'Your organisation'}</span>
              </span>
            </Link>
            <UserMenu user={user} className="max-w-44 shrink-0 sm:max-w-56" />
          </div>
          <PortalNav />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-3 py-5 sm:px-6 sm:py-6">{children}</main>
      <AutoRefresh />
    </div>
  );
}
