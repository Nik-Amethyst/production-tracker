'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Gauge, ListOrdered, SquareKanban, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/work', label: 'Overview', icon: Gauge },
  { href: '/work/steps', label: 'Steps', icon: SquareKanban },
  { href: '/work/orders', label: 'Orders', icon: ListOrdered },
];

const isActive = (pathname: string, href: string) =>
  href === '/work' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

/** The simple app's three tabs: big enough to hit with a thumb, full width on a phone. */
export function WorkNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main">
      <ul className="grid grid-cols-3 gap-1 sm:flex">
        {TABS.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 items-center justify-center gap-2 rounded-md px-4 font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/30',
                  active ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
