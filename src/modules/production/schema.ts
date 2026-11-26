import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const recipeLines = sqliteTable('recipe_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  // No FK: refers to catalog's stations.id (module boundary).
  stepId: integer('step_id').notNull(),
  // No FK: crosses the module boundary into inventory.
  resourceId: integer('resource_id').notNull(),
  quantityPerUnit: real('quantity_per_unit').notNull(),
});

export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    code: text('code').notNull().unique(),
    product: text('product').notNull(),
    caseRef: text('case_ref').notNull(),
    quantity: integer('quantity').notNull(),
    priority: text('priority').notNull(),
    dueDate: text('due_date').notNull(),
    status: text('status').notNull(),
    currentStepId: integer('current_step_id'),
    stage: text('stage'),
    reworkCount: integer('rework_count').notNull().default(0),
    version: integer('version').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('orders_status_idx').on(t.status)],
);
