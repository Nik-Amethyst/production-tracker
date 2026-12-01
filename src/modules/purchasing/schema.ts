import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const purchaseReceipts = sqliteTable('purchase_receipts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  supplier: text('supplier').notNull(),
  supplierRef: text('supplier_ref').notNull().default(''),
  receivedDate: text('received_date').notNull(),
  note: text('note').notNull().default(''),
  status: text('status').notNull(),
  version: integer('version').notNull().default(0),
  createdAt: text('created_at').notNull(),
  postedAt: text('posted_at'),
  postedBy: text('posted_by'),
}, (t) => [index('purchase_receipts_status_idx').on(t.status)]);

export const receiptLines = sqliteTable('receipt_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  receiptId: integer('receipt_id').notNull().references(() => purchaseReceipts.id),
  // No FKs to inventory tables: they cross the module boundary.
  resourceId: integer('resource_id').notNull(),
  quantity: real('quantity').notNull(),
  uomId: integer('uom_id').notNull(),
  lot: text('lot').notNull().default(''),
  /** YYYY-MM-DD, for a material with expiry (ADR-35); null otherwise. */
  expiresOn: text('expires_on'),
  stockQuantity: real('stock_quantity'),
  /** ADR-47: one serial per unit received, one per line of text, for a material with serial numbers. */
  serials: text('serials').notNull().default(''),
}, (t) => [index('receipt_lines_receipt_idx').on(t.receiptId)]);
