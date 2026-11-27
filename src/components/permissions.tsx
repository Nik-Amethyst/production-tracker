'use client';

import { createContext, useContext } from 'react';
import type { Permission } from '@/modules/identity';

/**
 * What the signed-in user may change, worked out on the server by the (app) layout (ADR-30).
 * Client components use it only to hide controls; every action checks the role again.
 */
const Ctx = createContext<readonly Permission[]>([]);

export function PermissionsProvider({ allowed, children }: { allowed: readonly Permission[]; children: React.ReactNode }) {
  return <Ctx.Provider value={allowed}>{children}</Ctx.Provider>;
}

export function useCan(permission: Permission): boolean {
  return useContext(Ctx).includes(permission);
}

/** Renders its children only when the signed-in user has the permission. */
export function IfCan({ permission, children }: { permission: Permission; children: React.ReactNode }) {
  return useCan(permission) ? children : null;
}
