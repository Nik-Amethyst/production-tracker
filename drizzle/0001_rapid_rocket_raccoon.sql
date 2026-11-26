-- The demo database is disposable. `unit` (text) becomes `uom_id`, which needs a table rebuild,
-- so clear everything that references resources first and drop the seeded marker: with
-- SEED_MODE=if-empty the app then reseeds on next start.
DELETE FROM `order_events`;--> statement-breakpoint
DELETE FROM `stock_movements`;--> statement-breakpoint
DELETE FROM `orders`;--> statement-breakpoint
DELETE FROM `recipe_lines`;--> statement-breakpoint
DELETE FROM `steps`;--> statement-breakpoint
DELETE FROM `app_meta`;--> statement-breakpoint
CREATE TABLE `uom_conversions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`from_uom_id` integer NOT NULL,
	`to_uom_id` integer NOT NULL,
	`factor` real NOT NULL,
	`resource_id` integer,
	FOREIGN KEY (`from_uom_id`) REFERENCES `uoms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_uom_id`) REFERENCES `uoms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resource_id`) REFERENCES `resources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uom_conversions_from_to_resource` ON `uom_conversions` (`from_uom_id`,`to_uom_id`,`resource_id`);--> statement-breakpoint
CREATE TABLE `uoms` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`dimension` text NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uoms_code_unique` ON `uoms` (`code`);--> statement-breakpoint
DROP TABLE `resources`;--> statement-breakpoint
CREATE TABLE `resources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`uom_id` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`on_hand` real DEFAULT 0 NOT NULL,
	`reserved` real DEFAULT 0 NOT NULL,
	`low_stock_threshold` real,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`uom_id`) REFERENCES `uoms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `resources_code_unique` ON `resources` (`code`);--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `receipt_id` integer;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `receipt_code` text;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `lot` text;