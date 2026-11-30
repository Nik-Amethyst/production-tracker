import Link from 'next/link';
import { PanelsTopLeft } from 'lucide-react';
import { getDb } from '@/shared/db/client';
import { listProducts } from '@/modules/catalog';
import { listCustomers } from '@/modules/customers';
import { can, permissionsOf } from '@/modules/identity';
import { requireStaff } from '@/lib/session';
import { AutoRefresh } from '@/components/auto-refresh';
import { BrandMark } from '@/components/brand-mark';
import { NewOrderDialog } from '@/components/new-order-dialog';
import { PermissionsProvider } from '@/components/permissions';
import { UserMenu } from '@/components/user-menu';
import { WorkNav } from '@/components/work/work-nav';

/**
 * The simple user app: the brief's four tasks and nothing else, phone first. It shares every
 * module, server action and dialog with the full app, so the rules are the same in both.
 */
export default async function WorkLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await requireStaff();
  const db = getDb();
  const mayOrder = can(user.role, 'orders.manage');
  const products = mayOrder
    ? listProducts(db).filter((p) => p.orderable).map(({ id, code, name }) => ({ id, code, name }))
    : [];
  const customers = mayOrder ? listCustomers(db).map(({ id, name }) => ({ id, name })) : [];
  return (
    <PermissionsProvider allowed={permissionsOf(user.role)}>
      <div className="min-h-dvh bg-sidebar/40">
        <header className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="mx-auto grid max-w-5xl gap-2 px-3 py-2 sm:px-6">
            <div className="flex items-center justify-between gap-3">
              <Link href="/work" className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
                <BrandMark className="h-4 w-12 shrink-0 text-primary" />
                <span className="font-semibold"><span className="sr-only sm:not-sr-only">Production </span>Tracker</span>
              </Link>
              <div className="flex min-w-0 items-center gap-1">
                <Link href="/" title="Full view: setup, receipts, lots and reports" aria-label="Full view"
                  className="flex min-h-9 items-center gap-1.5 rounded-md px-2 text-[0.8125rem] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">
                  <PanelsTopLeft aria-hidden className="size-4" />
                  <span className="hidden sm:inline">Full view</span>
                </Link>
                <UserMenu user={user} className="max-w-48 sm:max-w-56" />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <WorkNav />
              {mayOrder && <NewOrderDialog className="min-h-11 w-full sm:w-auto" products={products} customers={customers} />}
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-3 py-5 sm:px-6 sm:py-6">{children}</main>
      </div>
      <AutoRefresh />
    </PermissionsProvider>
  );
}
