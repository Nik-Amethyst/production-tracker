import type { Metadata } from 'next';
import Link from 'next/link';
import localFont from 'next/font/local';
import { getDb } from '@/shared/db/client';
import { formatDateTime } from '@/shared/format';
import { getSeededAt } from '@/seed/seed';
import { listProducts } from '@/modules/catalog';
import { AppNav } from '@/components/app-nav';
import { AutoRefresh } from '@/components/auto-refresh';
import { BrandMark } from '@/components/brand-mark';
import { NewOrderDialog } from '@/components/new-order-dialog';
import { OperatorChip } from '@/components/operator-name';
import { ResetDemoButton } from '@/components/reset-demo-button';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

// Self-hosted (IBM Plex, SIL OFL; latin subset) so builds need no network access.
const plexSans = localFont({
  variable: '--font-plex-sans',
  display: 'swap',
  src: [
    { path: './fonts/ibm-plex-sans-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/ibm-plex-sans-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/ibm-plex-sans-latin-600-normal.woff2', weight: '600', style: 'normal' },
  ],
});

const plexMono = localFont({
  variable: '--font-plex-mono',
  display: 'swap',
  src: [
    { path: './fonts/ibm-plex-mono-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/ibm-plex-mono-latin-500-normal.woff2', weight: '500', style: 'normal' },
  ],
});

export const metadata: Metadata = {
  title: { default: 'Production Tracker', template: '%s | Production Tracker' },
  description: 'Order tracking for an implant production line',
};

// Every page reads live SQLite data; never prerender at build time.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const db = getDb();
  const seededAt = getSeededAt(db);
  const orderable = listProducts(db).filter((p) => p.orderable).map(({ id, code, name }) => ({ id, code, name }));
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body>
        <div className="min-h-dvh md:grid md:grid-cols-[232px_minmax(0,1fr)] print:block">
          <aside className="print:hidden flex flex-col gap-3 border-b border-sidebar-border bg-sidebar p-3 md:sticky md:top-0 md:h-dvh md:gap-5 md:border-r md:border-b-0 md:p-4">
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
              <NewOrderDialog className="w-auto md:w-full" products={orderable} />
            </div>

            <AppNav />

            <div className="flex items-center justify-between gap-2 border-t border-sidebar-border pt-3 md:mt-auto md:flex-col md:items-stretch md:gap-3">
              <OperatorChip className="md:w-full" />
              <div className="flex flex-col items-end gap-0.5 md:items-start">
                <ResetDemoButton />
                <p className="hidden px-1 text-xs text-muted-foreground md:block">
                  Demo data since{' '}
                  {seededAt ? (
                    <time data-testid="seeded-at" dateTime={seededAt}>
                      {formatDateTime(seededAt)}
                    </time>
                  ) : (
                    'not seeded'
                  )}
                </p>
              </div>
            </div>
          </aside>

          <main className="min-w-0 px-4 py-6 md:px-8 md:py-8 print:p-0">
            {/* Pages marked data-wide (the board) use the full width; the rest stay readable at 1280px. */}
            <div className="mx-auto max-w-[1280px] has-[[data-wide]]:max-w-none">{children}</div>
          </main>
        </div>
        <Toaster theme="light" position="bottom-right" richColors={false} closeButton />
        <AutoRefresh />
      </body>
    </html>
  );
}
