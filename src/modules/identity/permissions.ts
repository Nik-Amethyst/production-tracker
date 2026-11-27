export const ROLES = ['ADMIN', 'PLANNER', 'OPERATOR', 'QA'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Admin', PLANNER: 'Planner', OPERATOR: 'Operator', QA: 'QA',
};

/** What each permission lets you do, worded to finish "Your role (X) cannot …". */
const PERMISSIONS = {
  'users.manage': 'manage users',
  'demo.reset': 'reset the demo data',
  'orders.manage': 'create or cancel orders',
  'receipts.manage': 'create or post receipts',
  'setup.manage': 'change setup or products',
  'steps.run': 'start or complete production steps',
  'inspection.decide': 'start, pass or fail inspection steps',
  'lots.hold': 'hold or release lots',
} as const;
export type Permission = keyof typeof PERMISSIONS;

const GRANTS: Record<Exclude<Role, 'ADMIN'>, readonly Permission[]> = {
  PLANNER: ['orders.manage', 'receipts.manage', 'setup.manage'],
  OPERATOR: ['steps.run'],
  QA: ['inspection.decide', 'lots.hold'],
};

/** Admin can do everything; every other role only what it is granted. */
export function can(role: Role, permission: Permission): boolean {
  return role === 'ADMIN' || GRANTS[role].includes(permission);
}

/** Every permission the role has, for the client to hide what it cannot use. */
export function permissionsOf(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}

export function refusal(role: Role, permission: Permission): string {
  return `Your role (${ROLE_LABEL[role]}) cannot ${PERMISSIONS[permission]}.`;
}

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);
