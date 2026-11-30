import Link from 'next/link';
import { Plus } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { getCustomer } from '@/modules/customers';
import { hasGoogle } from '@/modules/identity';
import { googleConfig } from '@/lib/google-oauth';
import { GoogleLinkNotice } from '@/components/portal/google-link';
import { Suspense } from 'react';
import { requireCustomer } from '@/lib/session';
import { AutoRefresh } from '@/components/auto-refresh';
import { BrandMark } from '@/components/brand-mark';
import { UserMenu } from '@/components/user-menu';
import { PortalNav } from '@/components/portal/portal-nav';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The customer portal (ADR-38) in the first app's shell (ADR-40): the same sidebar, Dashboard,
 * Production board and Orders, showing only this customer's orders and no staff pages or buttons.
 */
export default async function PortalLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await requireCustomer();
  const db = getDb();
  const customer = getCustomer(db, user.customerId);
  // Google sign-in (ADR-44): offer to connect it while it is set up here and not linked yet.
  const google = googleConfig() ? (hasGoogle(db, user.id) ? 'linked' : 'offer') : null;
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_minmax(0,1fr)] print:block">
      <aside className="print:hidden flex flex-col gap-3 border-b border-sidebar-border bg-sidebar p-3 md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:gap-5 md:border-r md:border-b-0 md:p-4">
        <div className="flex items-center justify-between gap-3 md:flex-col md:items-stretch md:gap-5">
          <Link href="/portal"
            className="flex min-w-0 items-center gap-2.5 rounded-md px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:px-2">
            <BrandMark className="h-4 w-12 shrink-0 text-primary" />
            <span className="min-w-0 leading-tight">
              <span className="block font-semibold">Production Tracker</span>
              <span className="block truncate text-xs text-muted-foreground" data-testid="portal-customer">{customer?.name ?? 'Your organisation'}</span>
            </span>
          </Link>
          <Link href="/portal/orders/new" className={cn(buttonVariants(), 'w-auto shrink-0 md:w-full')}>
            <Plus aria-hidden />New order
          </Link>
        </div>

        <PortalNav />

        <div className="flex items-center justify-between gap-2 border-t border-sidebar-border pt-3 md:mt-auto md:flex-col md:items-stretch md:gap-3">
          <UserMenu user={user} className="md:w-full" />
          {google === 'offer' && (
            <a href="/auth/google?mode=link" data-testid="connect-google"
              className="rounded-md px-1 text-xs font-medium text-primary underline-offset-3 hover:underline focus-visible:ring-3 focus-visible:ring-ring/30 outline-none md:px-0">
              Connect Google sign-in
            </a>
          )}
          {google === 'linked' && <span className="px-1 text-xs text-muted-foreground md:px-0" data-testid="google-linked">Signs in with Google</span>}
        </div>
      </aside>

      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8 print:p-0">
        <div className="mx-auto max-w-[1280px] has-[[data-wide]]:max-w-none">{children}</div>
      </main>
      <AutoRefresh />
      <Suspense><GoogleLinkNotice /></Suspense>
    </div>
  );
}
