import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Who an order is made for: a hospital or clinic (ADR-36). */
export const customers = sqliteTable('customers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  contactName: text('contact_name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  address: text('address').notNull().default(''),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Optimistic lock for edits (ADR-33). */
  version: integer('version').notNull().default(0),
});
