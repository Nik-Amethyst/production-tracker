import { sql } from 'drizzle-orm';
import { integer, real, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const uoms = sqliteTable('uoms', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  dimension: text('dimension').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for edits (ADR-33): an edit names the version it saw; each write bumps it. */
  version: integer('version').notNull().default(0),
});

export const uomConversions = sqliteTable('uom_conversions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fromUomId: integer('from_uom_id').notNull().references(() => uoms.id),
  toUomId: integer('to_uom_id').notNull().references(() => uoms.id),
  factor: real('factor').notNull(),
  resourceId: integer('resource_id').references(() => resources.id),
  /** Optimistic lock for edits (ADR-33): an edit names the version it saw; each write bumps it. */
  version: integer('version').notNull().default(0),
}, (t) => [unique('uom_conversions_from_to_resource').on(t.fromUomId, t.toUomId, t.resourceId)]);

export const resources = sqliteTable('resources', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  uomId: integer('uom_id').notNull().references(() => uoms.id),
  description: text('description').notNull().default(''),
  onHand: real('on_hand').notNull().default(0),
  reserved: real('reserved').notNull().default(0),
  lowStockThreshold: real('low_stock_threshold'),
  /** Materials only (ADR-35): each received lot carries an expiry date, and steps use the earliest first. */
  hasExpiry: integer('has_expiry', { mode: 'boolean' }).notNull().default(false),
  /** Stock items (ADR-47): every receipt line needs a lot. */
  hasLot: integer('has_lot', { mode: 'boolean' }).notNull().default(false),
  /** Stock items (ADR-47): every unit received or made needs its own serial number. */
  hasSerial: integer('has_serial', { mode: 'boolean' }).notNull().default(false),
  /** Kind PRODUCT (ADR-47): the product this stock item is. No FK: catalog's products.id. */
  productId: integer('product_id'),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for edits (ADR-33): an edit names the version it saw; each write bumps it. */
  version: integer('version').notNull().default(0),
});

/**
 * One serial-numbered unit of a stock item (ADR-47): received with a serial, or made by a
 * sub-order. `location` is where it is now: `Stock`, `<Station> - <Machine>` once a step that
 * uses it starts, `Used in <order>` once that step completes.
 */
export const serialUnits = sqliteTable('serial_units', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  resourceId: integer('resource_id').notNull().references(() => resources.id),
  serial: text('serial').notNull(),
  lot: text('lot'),
  location: text('location').notNull(),
  /** The order whose step has it now (picked at Start) or used it. No FK: production's orders.id. */
  orderId: integer('order_id'),
  orderCode: text('order_code'),
  /** The order that made it, for a product's unit. No FK. */
  madeByOrderId: integer('made_by_order_id'),
  at: text('at').notNull(),
}, (t) => [uniqueIndex('serial_units_serial_idx').on(t.resourceId, t.serial)]);

export const stockMovements = sqliteTable('stock_movements', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  resourceId: integer('resource_id').notNull().references(() => resources.id),
  orderId: integer('order_id'),
  orderCode: text('order_code'),
  stepId: integer('step_id'),
  type: text('type').notNull(),
  quantity: real('quantity').notNull(),
  actor: text('actor'),
  note: text('note'),
  receiptId: integer('receipt_id'),
  receiptCode: text('receipt_code'),
  lot: text('lot'),
  at: text('at').notNull(),
});

/**
 * When a lot of a material expires (ADR-35), set by the receipt that brought it in. One date per
 * lot: a later delivery of the same lot must carry the same date. Past it the lot is blocked.
 */
export const lotExpiries = sqliteTable('lot_expiries', {
  resourceId: integer('resource_id').notNull().references(() => resources.id),
  lot: text('lot').notNull(),
  expiresOn: text('expires_on').notNull(),
}, (t) => [uniqueIndex('lot_expiries_lot_idx').on(t.resourceId, t.lot)]);

/**
 * Lot holds (quarantine, ADR-27). A row with no releasedAt is a current hold; released rows stay
 * as history. While held, the lot's remaining stock is not available and consumption skips it.
 */
export const lotHolds = sqliteTable('lot_holds', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  resourceId: integer('resource_id').notNull().references(() => resources.id),
  lot: text('lot').notNull(),
  reason: text('reason').notNull(),
  heldBy: text('held_by'),
  heldAt: text('held_at').notNull(),
  releasedBy: text('released_by'),
  releasedAt: text('released_at'),
}, (t) => [
  // One current hold per lot, enforced by the database too (ADR-33).
  uniqueIndex('lot_holds_current_idx').on(t.resourceId, t.lot).where(sql`released_at is null`),
]);
