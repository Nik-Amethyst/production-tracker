import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const orderEvents = sqliteTable(
  'order_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull(),
    // Immutable snapshots so log reads never join across modules.
    orderCode: text('order_code').notNull(),
    type: text('type').notNull(),
    stepId: integer('step_id'),
    stepName: text('step_name'),
    payload: text('payload', { mode: 'json' }).notNull(),
    actor: text('actor'),
    at: text('at').notNull(),
  },
  (t) => [
    index('order_events_order_idx').on(t.orderId, t.id),
    index('order_events_id_desc_idx').on(sql`${t.id} desc`),
  ],
);
