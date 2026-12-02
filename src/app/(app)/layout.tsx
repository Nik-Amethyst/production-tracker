import { listCustomers } from '@/modules/customers';
import Link from 'next/link';
import { Smartphone } from 'lucide-react';
import { DB_KEYS, dbExists, getDb, getDbFor, hasWorkspaces, openDbKey } from '@/shared/db/client';
import { formatDateTime } from '@/shared/format';
import { getLoadedDataset, getSeededAt, workspaceSummary } from '@/seed/seed';
import { listProducts } from '@/modules/catalog';
import { can, permissionsOf } from '@/modules/identity';
import { requireStaff } from '@/lib/session';
import { AppNav } from '@/components/app-nav';
import { AutoRefresh } from '@/components/auto-refresh';
import { BrandMark } from '@/components/brand-mark';
import { NewOrderDialog } from '@/components/new-order-dialog';
import { ChangeDataButton, type WorkspaceInfo } from '@/components/change-data-button';
import { UserMenu } from '@/components/user-menu';
import { PermissionsProvider } from '@/components/permissions';

/** The app shell. Every page in this group needs a signed-in user (ADR-30); /login sits outside it. */
export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await requireStaff();
  const db = getDb();
  const seededAt = getSeededAt(db);
  // ADR-53: the demo copy or one of the workspaces is open.
  const openKey = openDbKey();
  const workspaces: WorkspaceInfo[] = DB_KEYS.filter((k) => k !== 'demo').map((key) => ({
    key, label: `Workspace ${key.slice(-1)}`, summary: dbExists(key) ? workspaceSummary(getDbFor(key)) : null,
  }));
  const orderable = listProducts(db)
    .filter((p) => p.orderable)
    .map(({ id, code, name }) => ({ id, code, name }));
  const customers = listCustomers(db).map(({ id, name }) => ({ id, name }));
  return (
    <PermissionsProvider allowed={permissionsOf(user.role)}>
      <div className="min-h-dvh md:grid md:grid-cols-[232px_minmax(0,1fr)] print:block">
        <aside className="print:hidden flex flex-col gap-3 border-b border-sidebar-border bg-sidebar p-3 md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:gap-5 md:border-r md:border-b-0 md:p-4">
          <div className="flex items-center justify-between gap-3 md:flex-col md:items-stretch md:gap-5">
            <Link
              href="/"
              className="flex items-center gap-2.5 rounded-md px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:px-2"
            >
              <BrandMark className="h-4 w-12 shrink-0 text-primary" />
              <span className="leading-tight">
                <span className="block font-semibold">Production Tracker</span>
                <span className="hidden text-xs text-muted-foreground md:block">Implant line</span>
              </span>
            </Link>
            {can(user.role, 'orders.manage') && (
              <NewOrderDialog className="w-auto md:w-full" products={orderable} customers={customers} />
            )}
          </div>

          <AppNav admin={can(user.role, 'users.manage')} />

          <Link href="/work"
            className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30">
            <Smartphone aria-hidden className="size-4 shrink-0" />
            Simple view
          </Link>

          <div className="flex items-center justify-between gap-2 border-t border-sidebar-border pt-3 md:mt-auto md:flex-col md:items-stretch md:gap-3">
            <UserMenu user={user} className="md:w-full" />
            <div className="flex flex-col items-end gap-0.5 md:items-start">
              {can(user.role, 'demo.reset') && (
                <ChangeDataButton open={openKey} dataset={getLoadedDataset(getDbFor('demo'))} workspaces={workspaces} workspacesAvailable={hasWorkspaces()} />
              )}
              <p data-testid="open-data" className="hidden px-1 text-xs text-muted-foreground md:block">
                {openKey !== 'demo' ? `${workspaces.find((w) => w.key === openKey)?.label} (your workspace)` : <>
                Demo data since{' '}
                {seededAt ? (
                  <time data-testid="seeded-at" dateTime={seededAt}>
                    {formatDateTime(seededAt)}
                  </time>
                ) : (
                  'not seeded'
                )}</>}
              </p>
            </div>
          </div>
        </aside>

        <main className="min-w-0 px-4 py-6 md:px-8 md:py-8 print:p-0">
          {/* Pages marked data-wide (the board) use the full width; the rest stay readable at 1280px. */}
          <div className="mx-auto max-w-[1280px] has-[[data-wide]]:max-w-none">{children}</div>
        </main>
      </div>
      <AutoRefresh />
    </PermissionsProvider>
  );
}
