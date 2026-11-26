'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Boxes, LayoutDashboard, ListOrdered, SquareKanban, Workflow } from 'lucide-react';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/board', label: 'Production board', icon: SquareKanban },
  { href: '/orders', label: 'Orders', icon: ListOrdered },
  { href: '/resources', label: 'Resources', icon: Boxes },
  { href: '/workflow', label: 'Workflow', icon: Workflow },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="relative -mx-1 overflow-x-auto md:mx-0 md:overflow-visible">
      <ul className="flex gap-0.5 px-1 md:flex-col md:px-0">
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href);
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
    </nav>
  );
}
