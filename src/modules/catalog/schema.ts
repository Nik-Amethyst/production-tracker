import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const stations = sqliteTable('stations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  /** Column order on the board. */
  sortOrder: integer('sort_order').notNull(),
  capacity: integer('capacity').notNull(),
  isInspection: integer('is_inspection', { mode: 'boolean' }).notNull().default(false),
  description: text('description').notNull().default(''),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for edits (ADR-33): an edit names the version it saw; each write bumps it. */
  version: integer('version').notNull().default(0),
});

export const products = sqliteTable('products', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for the whole definition (SOP + BOM). */
  revision: integer('revision').notNull().default(1),
  /** Optimistic lock for the header (name, description), separate from the definition's revision (ADR-33). */
  version: integer('version').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});

export const sopOperations = sqliteTable(
  'sop_operations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id').notNull().references(() => products.id),
    sequence: integer('sequence').notNull(),
    stationId: integer('station_id').notNull().references(() => stations.id),
    instructions: text('instructions').notNull().default(''),
  },
  (t) => [index('sop_operations_product_idx').on(t.productId)],
);

export const sopOperationResources = sqliteTable(
  'sop_operation_resources',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    operationId: integer('operation_id').notNull().references(() => sopOperations.id),
    // No FK: crosses the module boundary into inventory.
    resourceId: integer('resource_id').notNull(),
    quantityPerUnit: real('quantity_per_unit').notNull(),
  },
  (t) => [index('sop_operation_resources_op_idx').on(t.operationId)],
);

export const bomLines = sqliteTable(
  'bom_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    productId: integer('product_id').notNull().references(() => products.id),
    // No FK: crosses the module boundary into inventory.
    resourceId: integer('resource_id').notNull(),
    quantityPerUnit: real('quantity_per_unit').notNull(),
    operationSeq: integer('operation_seq').notNull(),
  },
  (t) => [index('bom_lines_product_idx').on(t.productId)],
);
