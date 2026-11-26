CREATE TABLE `bom_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`resource_id` integer NOT NULL,
	`quantity_per_unit` real NOT NULL,
	`operation_seq` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bom_lines_product_idx` ON `bom_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_code_unique` ON `products` (`code`);--> statement-breakpoint
CREATE TABLE `sop_operation_resources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`operation_id` integer NOT NULL,
	`resource_id` integer NOT NULL,
	`quantity_per_unit` real NOT NULL,
	FOREIGN KEY (`operation_id`) REFERENCES `sop_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sop_operation_resources_op_idx` ON `sop_operation_resources` (`operation_id`);--> statement-breakpoint
CREATE TABLE `sop_operations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`sequence` integer NOT NULL,
	`station_id` integer NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`station_id`) REFERENCES `stations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sop_operations_product_idx` ON `sop_operations` (`product_id`);--> statement-breakpoint
CREATE TABLE `stations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer NOT NULL,
	`capacity` integer NOT NULL,
	`is_inspection` integer DEFAULT false NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stations_code_unique` ON `stations` (`code`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_recipe_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`step_id` integer NOT NULL,
	`resource_id` integer NOT NULL,
	`quantity_per_unit` real NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_recipe_lines`("id", "step_id", "resource_id", "quantity_per_unit") SELECT "id", "step_id", "resource_id", "quantity_per_unit" FROM `recipe_lines`;--> statement-breakpoint
DROP TABLE `recipe_lines`;--> statement-breakpoint
ALTER TABLE `__new_recipe_lines` RENAME TO `recipe_lines`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
DROP TABLE `steps`;--> statement-breakpoint
-- steps became stations (new table, new columns): the demo data is stale, so drop the seeded marker
-- and let SEED_MODE=if-empty reseed.
DELETE FROM `app_meta`;
