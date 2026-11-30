'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Gauge, Plus, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/portal', label: 'My orders', icon: Gauge },
  { href: '/portal/orders/new', label: 'New order', icon: Plus },
];

/** The portal's two tabs. An order page counts as "My orders". */
export function PortalNav() {
  const pathname = usePathname();
  const active = (href: string) => (href === '/portal' ? pathname !== '/portal/orders/new' : pathname === href);
  return (
    <nav aria-label="Main">
      <ul className="grid grid-cols-2 gap-1 sm:flex">
        {TABS.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link href={href} aria-current={active(href) ? 'page' : undefined}
              className={cn(
                'flex min-h-11 items-center justify-center gap-2 rounded-md px-4 font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/30',
                active(href) ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}>
              <Icon aria-hidden className="size-4 shrink-0" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
