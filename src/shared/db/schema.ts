import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

export * from '@/modules/production/schema';
export * from '@/modules/catalog/schema';
export * from '@/modules/inventory/schema';
export * from '@/modules/traceability/schema';
export * from '@/modules/purchasing/schema';
export * from '@/modules/identity/schema';
export * from '@/modules/workforce/schema';
export * from '@/modules/customers/schema';

export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
