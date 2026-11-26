-- Orders now follow a route copied from their product. The demo database is disposable: the old
-- orders cannot be given a product, so the table is rebuilt empty (before the new tables that
-- reference it) and the seeded marker is cleared so SEED_MODE=if-empty reseeds everything.
DROP TABLE `recipe_lines`;--> statement-breakpoint
DROP TABLE `orders`;--> statement-breakpoint
CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`product_id` integer NOT NULL,
	`product_revision` integer NOT NULL,
	`product` text NOT NULL,
	`case_ref` text NOT NULL,
	`quantity` integer NOT NULL,
	`priority` text NOT NULL,
	`due_date` text NOT NULL,
	`status` text NOT NULL,
	`current_step_id` integer,
	`current_operation_id` integer,
	`stage` text,
	`rework_count` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_code_unique` ON `orders` (`code`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);--> statement-breakpoint
CREATE INDEX `orders_product_idx` ON `orders` (`product_id`);--> statement-breakpoint
CREATE TABLE `order_operations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`sequence` integer NOT NULL,
	`station_id` integer NOT NULL,
	`station_name` text NOT NULL,
	`is_inspection` integer NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_operations_order_idx` ON `order_operations` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_operations_station_idx` ON `order_operations` (`station_id`);--> statement-breakpoint
CREATE TABLE `order_operation_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`operation_id` integer NOT NULL,
	`resource_id` integer NOT NULL,
	`quantity_per_unit` real NOT NULL,
	FOREIGN KEY (`operation_id`) REFERENCES `order_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_operation_lines_op_idx` ON `order_operation_lines` (`operation_id`);--> statement-breakpoint
CREATE INDEX `order_operation_lines_resource_idx` ON `order_operation_lines` (`resource_id`);--> statement-breakpoint
DELETE FROM `app_meta`;
