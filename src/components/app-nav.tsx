'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Boxes, Building2, Cog, Fingerprint, KeyRound, LayoutDashboard, ListOrdered, Package, Receipt, Ruler, ScanSearch, SquareKanban, Users, Warehouse, Workflow,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type NavLink = { href: string; label: string; icon: LucideIcon };
export type NavGroup = { label: string; links: NavLink[] };

const GROUPS: { label: string; links: NavLink[] }[] = [
  {
    label: 'Operations',
    links: [
      { href: '/', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/board', label: 'Production board', icon: SquareKanban },
      { href: '/orders', label: 'Orders', icon: ListOrdered },
      { href: '/receipts', label: 'Receipts', icon: Receipt },
      { href: '/resources', label: 'Stock', icon: Warehouse },
      { href: '/lots', label: 'Lots', icon: ScanSearch },
      { href: '/trace', label: 'Trace', icon: Fingerprint },
    ],
  },
  {
    label: 'Setup',
    links: [
      { href: '/setup/products', label: 'Products', icon: Package },
      { href: '/setup/customers', label: 'Customers', icon: Building2 },
      { href: '/setup/materials', label: 'Materials', icon: Boxes },
      { href: '/setup/machines', label: 'Machines', icon: Cog },
      { href: '/setup/labour', label: 'Labour', icon: Users },
      { href: '/setup/stations', label: 'Stations', icon: Workflow },
      { href: '/setup/units', label: 'Units', icon: Ruler },
    ],
  },
];

function matches(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** The current link is the longest one the path is under, so /portal is not lit on /portal/board. */
function currentHref(pathname: string, groups: NavGroup[]): string | undefined {
  return groups.flatMap((g) => g.links.map((l) => l.href)).filter((h) => matches(pathname, h))
    .sort((a, b) => b.length - a.length)[0];
}

const ADMIN: { label: string; links: NavLink[] } = {
  label: 'Admin', links: [{ href: '/users', label: 'Users', icon: KeyRound }],
};

/**
 * `admin` adds the Admin group; the Users page and its actions check the role again on the server.
 * `groups` replaces the staff links (the customer portal's sidebar, ADR-40).
 */
export function AppNav({ admin = false, groups: custom }: { admin?: boolean; groups?: NavGroup[] }) {
  const pathname = usePathname();
  const groups = custom ?? (admin ? [...GROUPS, ADMIN] : GROUPS);
  const current = currentHref(pathname, groups);
  return (
    <nav aria-label="Main" className="relative -mx-1 overflow-x-auto md:mx-0 md:overflow-visible">
      <div className="flex gap-3 px-1 md:flex-col md:gap-5 md:px-0">
        {groups.map((group) => (
          <div key={group.label} className="flex items-center md:block">
            <p aria-hidden className="mb-1 hidden px-2 text-xs text-muted-foreground md:block">{group.label}</p>
            <ul aria-label={group.label} className="flex gap-0.5 md:flex-col">
              {group.links.map(({ href, label, icon: Icon }) => {
                const active = href === current;
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2 py-1.5 whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/30',
                        active
                          ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon aria-hidden className={cn('size-4 shrink-0', active && 'text-primary')} />
                      {label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
