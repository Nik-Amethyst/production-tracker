import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

/**
 * What a customer ordered at once (ADR-41): one or more items, each its own production order with
 * its own route. Shared by its items: the customer, case reference and needed-by date.
 */
export const customerOrders = sqliteTable('customer_orders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  // No FK: refers to customers' customers.id (module boundary).
  customerId: integer('customer_id').notNull(),
  caseRef: text('case_ref').notNull(),
  dueDate: text('due_date').notNull(),
  createdAt: text('created_at').notNull(),
  createdBy: text('created_by').notNull(),
  /** ADR-50: when it was shipped (every item finished), by whom, and the courier's reference. */
  shippedAt: text('shipped_at'),
  shippedBy: text('shipped_by'),
  shipRef: text('ship_ref'),
});

export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull().unique(),
    // No FK: refers to catalog's products.id (module boundary).
    productId: integer('product_id').notNull(),
    /** The product's revision when the order copied its route. */
    productRevision: integer('product_revision').notNull(),
    /** The product's name at order time (a snapshot, like the route). */
    product: text('product').notNull(),
    caseRef: text('case_ref').notNull(),
    quantity: integer('quantity').notNull(),
    priority: text('priority').notNull(),
    dueDate: text('due_date').notNull(),
    status: text('status').notNull(),
    /** The current operation's station id (denormalised for the board and capacity counts). No FK. */
    currentStepId: integer('current_step_id'),
    /** The current order_operations.id. Kept after cancel, like currentStepId. */
    currentOperationId: integer('current_operation_id'),
    stage: text('stage'),
    /**
     * Who is doing the current step: set by Start, cleared when the stage leaves IN_PROGRESS.
     * No FK: workforce's labourers.id (module boundary).
     */
    labourId: integer('labour_id'),
    /** Which machine runs the current step (ADR-34); same lifetime as labourId. No FK: catalog's machines.id. */
    machineId: integer('machine_id'),
    /** The product's shelf life, copied at creation like the route (ADR-35); null = no expiry. */
    shelfLifeAmount: integer('shelf_life_amount'),
    shelfLifeUnit: text('shelf_life_unit', { enum: ['DAY', 'MONTH', 'YEAR'] }),
    /** Set when the order finishes: the finish date (server local) plus the shelf life. */
    expiresOn: text('expires_on'),
    /** Who the order is for (ADR-36); null only for orders made before customers. No FK: customers module. */
    customerId: integer('customer_id'),
    /** The customer order this is an item of, and its number there (ADR-41); null for staff-made orders. */
    customerOrderId: integer('customer_order_id').references((): AnySQLiteColumn => customerOrders.id),
    itemNo: integer('item_no'),
    /** Copied from the product at creation (ADR-36, ADR-47): one lot, a serial per unit, both or neither. */
    hasLot: integer('has_lot', { mode: 'boolean' }).notNull().default(true),
    hasSerial: integer('has_serial', { mode: 'boolean' }).notNull().default(false),
    /**
     * A sub-order (ADR-47): the order that uses what this one makes, and the operation of that
     * order that uses it. Null for orders people create.
     */
    parentOrderId: integer('parent_order_id').references((): AnySQLiteColumn => orders.id),
    parentOperationId: integer('parent_operation_id'),
    /** Where the order's work is now (ADR-47): Stock, "<Station> - <Machine>", Finished Good Stock, Used in <order>. */
    location: text('location').notNull().default('Stock'),
    reworkCount: integer('rework_count').notNull().default(0),
    version: integer('version').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('orders_status_idx').on(t.status),
    index('orders_product_idx').on(t.productId),
    index('orders_parent_idx').on(t.parentOrderId),
    // One person, one step at a time — enforced by the database too, not only by startStep.
    uniqueIndex('orders_labour_busy_idx').on(t.labourId).where(sql`labour_id is not null`),
    // One machine, one step at a time (ADR-34).
    uniqueIndex('orders_machine_busy_idx').on(t.machineId).where(sql`machine_id is not null`),
  ],
);

/** The order's own route, copied from its product's SOP when the order is created. */
export const orderOperations = sqliteTable(
  'order_operations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull().references(() => orders.id),
    sequence: integer('sequence').notNull(),
    // No FK: refers to catalog's stations.id (module boundary).
    stationId: integer('station_id').notNull(),
    stationName: text('station_name').notNull(),
    isInspection: integer('is_inspection', { mode: 'boolean' }).notNull(),
    /** Copied from the station at creation (ADR-43): the customer approves this step's work. */
    needsApproval: integer('needs_approval', { mode: 'boolean' }).notNull().default(false),
    instructions: text('instructions').notNull().default(''),
  },
  (t) => [
    index('order_operations_order_idx').on(t.orderId),
    index('order_operations_station_idx').on(t.stationId),
  ],
);

/** The copied recipe of one operation: its machine lines plus the BOM lines it consumes. */
export const orderOperationLines = sqliteTable(
  'order_operation_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    operationId: integer('operation_id').notNull().references(() => orderOperations.id),
    // No FK: crosses the module boundary into inventory.
    resourceId: integer('resource_id').notNull(),
    quantityPerUnit: real('quantity_per_unit').notNull(),
  },
  (t) => [
    index('order_operation_lines_op_idx').on(t.operationId),
    index('order_operation_lines_resource_idx').on(t.resourceId),
  ],
);

/**
 * The numbers a finished order's devices carry (ADR-36): one SERIAL per unit or one LOT for the
 * order, assigned when it finishes. Unique, so a number always leads back to one order.
 */
export const deviceIds = sqliteTable(
  'device_ids',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull().references(() => orders.id),
    kind: text('kind', { enum: ['SERIAL', 'LOT'] }).notNull(),
    code: text('code').notNull().unique(),
  },
  (t) => [index('device_ids_order_idx').on(t.orderId)],
);
