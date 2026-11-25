import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const resources = sqliteTable('resources', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  unit: text('unit').notNull(),
  onHand: real('on_hand').notNull().default(0),
  reserved: real('reserved').notNull().default(0),
  lowStockThreshold: real('low_stock_threshold'),
});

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
  at: text('at').notNull(),
});
