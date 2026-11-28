CREATE TABLE `labour_role_stations` (
	`role_id` integer NOT NULL,
	`station_id` integer NOT NULL,
	PRIMARY KEY(`role_id`, `station_id`),
	FOREIGN KEY (`role_id`) REFERENCES `labour_roles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `labour_role_stations_station_idx` ON `labour_role_stations` (`station_id`);--> statement-breakpoint
CREATE TABLE `labour_roles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `labour_roles_code_unique` ON `labour_roles` (`code`);--> statement-breakpoint
CREATE TABLE `labourers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`role_id` integer NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `labour_roles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `labourers_role_idx` ON `labourers` (`role_id`);--> statement-breakpoint
ALTER TABLE `orders` ADD `labour_id` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `orders_labour_busy_idx` ON `orders` (`labour_id`) WHERE labour_id is not null;--> statement-breakpoint
-- Data (ADR-32): each LABOUR resource becomes a role, working at every station whose SOP booked it.
INSERT INTO `labour_roles` (`code`, `name`, `description`, `active`)
  SELECT `code`, `name`, `description`, `active` FROM `resources` WHERE `kind` = 'LABOUR';--> statement-breakpoint
INSERT OR IGNORE INTO `labour_role_stations` (`role_id`, `station_id`)
  SELECT DISTINCT lr.`id`, op.`station_id`
  FROM `sop_operation_resources` l
  JOIN `sop_operations` op ON op.`id` = l.`operation_id`
  JOIN `resources` r ON r.`id` = l.`resource_id` AND r.`kind` = 'LABOUR'
  JOIN `labour_roles` lr ON lr.`code` = r.`code`;--> statement-breakpoint
-- Labour leaves the recipe: SOP lines, order routes, its hour movements and conversions.
DELETE FROM `sop_operation_resources` WHERE `resource_id` IN (SELECT `id` FROM `resources` WHERE `kind` = 'LABOUR');--> statement-breakpoint
DELETE FROM `order_operation_lines` WHERE `resource_id` IN (SELECT `id` FROM `resources` WHERE `kind` = 'LABOUR');--> statement-breakpoint
DELETE FROM `stock_movements` WHERE `resource_id` IN (SELECT `id` FROM `resources` WHERE `kind` = 'LABOUR');--> statement-breakpoint
DELETE FROM `uom_conversions` WHERE `resource_id` IN (SELECT `id` FROM `resources` WHERE `kind` = 'LABOUR');--> statement-breakpoint
DELETE FROM `resources` WHERE `kind` = 'LABOUR';
