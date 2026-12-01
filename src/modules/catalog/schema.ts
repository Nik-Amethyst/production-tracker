import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const stations = sqliteTable('stations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  /** Column order on the board. */
  sortOrder: integer('sort_order').notNull(),
  /**
   * How many orders may be in progress here (ADR-34): the station's machines, the people who may
   * work here, the number in `capacity`, or no limit. `capacity` counts only for FIXED.
   */
  capacityMode: text('capacity_mode', { enum: ['MACHINES', 'LABOUR', 'FIXED', 'UNLIMITED'] }).notNull().default('FIXED'),
  capacity: integer('capacity').notNull(),
  isInspection: integer('is_inspection', { mode: 'boolean' }).notNull().default(false),
  /** ADR-43: after this step the customer approves before the order moves on (e.g. Design Review). */
  needsApproval: integer('needs_approval', { mode: 'boolean' }).notNull().default(false),
  description: text('description').notNull().default(''),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for edits (ADR-33): an edit names the version it saw; each write bumps it. */
  version: integer('version').notNull().default(0),
});

/**
 * A physical machine (ADR-34): its ID, name, type (a MACHINE resource that product steps book
 * hours on) and the station it stands at. Start picks one, so one machine runs one step at a time.
 */
export const machines = sqliteTable(
  'machines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The machine ID people read off the machine, e.g. CNC-01. */
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    // No FK: crosses the module boundary into inventory.
    typeId: integer('type_id').notNull(),
    /** Null: not at any station, so it cannot be picked. */
    stationId: integer('station_id').references(() => stations.id),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** Optimistic lock for edits (ADR-33). */
    version: integer('version').notNull().default(0),
  },
  (t) => [index('machines_station_idx').on(t.stationId)],
);

export const products = sqliteTable('products', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for the whole definition (SOP + BOM). */
  revision: integer('revision').notNull().default(1),
  /**
   * Shelf life, part of the definition (ADR-35): a finished order expires this long after it
   * finished. Null amount = the product has no expiry date.
   */
  shelfLifeAmount: integer('shelf_life_amount'),
  shelfLifeUnit: text('shelf_life_unit', { enum: ['DAY', 'MONTH', 'YEAR'] }),
  /** How finished devices are identified (ADR-36, ADR-47): one lot number per order, a serial per unit, both or neither. */
  hasLot: integer('has_lot', { mode: 'boolean' }).notNull().default(true),
  hasSerial: integer('has_serial', { mode: 'boolean' }).notNull().default(false),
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
