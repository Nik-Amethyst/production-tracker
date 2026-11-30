'use client';

import { LayoutDashboard, ListOrdered, SquareKanban } from 'lucide-react';
import { AppNav, type NavGroup } from '@/components/app-nav';

/** The portal's sidebar links (ADR-40): the first app's pages, for one customer's orders. */
const GROUPS: NavGroup[] = [{
  label: 'My orders',
  links: [
    { href: '/portal', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/portal/board', label: 'Production board', icon: SquareKanban },
    { href: '/portal/orders', label: 'Orders', icon: ListOrdered },
  ],
}];

/** Defined on the client: icons are components, which a server layout cannot pass down. */
export function PortalNav() {
  return <AppNav groups={GROUPS} />;
}
