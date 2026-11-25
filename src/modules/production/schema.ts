import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const steps = sqliteTable('steps', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  sequence: integer('sequence').notNull().unique(),
  capacity: integer('capacity').notNull(),
  isInspection: integer('is_inspection', { mode: 'boolean' }).notNull().default(false),
  description: text('description').notNull().default(''),
});

export const recipeLines = sqliteTable('recipe_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  stepId: integer('step_id').notNull().references(() => steps.id),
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
