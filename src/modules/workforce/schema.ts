import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** A kind of worker (Technician, QA inspector …). Which stations it may work at is below. */
export const labourRoles = sqliteTable('labour_roles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for edits (ADR-33): an edit names the version it saw; each write bumps it. */
  version: integer('version').notNull().default(0),
});

/** Role ↔ station, many-to-many: a station can take several roles, a role several stations. */
export const labourRoleStations = sqliteTable(
  'labour_role_stations',
  {
    roleId: integer('role_id').notNull().references(() => labourRoles.id, { onDelete: 'cascade' }),
    // No FK: catalog's stations.id (module boundary).
    stationId: integer('station_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.stationId] }), index('labour_role_stations_station_idx').on(t.stationId)],
);

/** A person who does the work. One role; the name is unique so a pick list is never ambiguous. */
export const labourers = sqliteTable(
  'labourers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    roleId: integer('role_id').notNull().references(() => labourRoles.id),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** Optimistic lock for edits (ADR-33). */
    version: integer('version').notNull().default(0),
  },
  (t) => [index('labourers_role_idx').on(t.roleId)],
);
