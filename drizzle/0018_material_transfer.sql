CREATE TABLE `serial_units` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`resource_id` integer NOT NULL,
	`serial` text NOT NULL,
	`lot` text,
	`location` text NOT NULL,
	`order_id` integer,
	`order_code` text,
	`made_by_order_id` integer,
	`at` text NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `serial_units_serial_idx` ON `serial_units` (`resource_id`,`serial`);--> statement-breakpoint
ALTER TABLE `orders` ADD `has_lot` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `has_serial` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `parent_order_id` integer REFERENCES orders(id);--> statement-breakpoint
ALTER TABLE `orders` ADD `parent_operation_id` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `location` text DEFAULT 'Stock' NOT NULL;--> statement-breakpoint
CREATE INDEX `orders_parent_idx` ON `orders` (`parent_order_id`);--> statement-breakpoint
ALTER TABLE `products` ADD `has_lot` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `has_serial` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `resources` ADD `has_lot` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `resources` ADD `has_serial` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `resources` ADD `product_id` integer;--> statement-breakpoint
UPDATE `products` SET `has_serial` = (`tracking` = 'SERIAL'), `has_lot` = (`tracking` = 'LOT');--> statement-breakpoint
UPDATE `orders` SET `has_serial` = (`tracking` = 'SERIAL'), `has_lot` = (`tracking` = 'LOT');--> statement-breakpoint
UPDATE `resources` SET `has_lot` = 1 WHERE `kind` = 'MATERIAL';--> statement-breakpoint
INSERT INTO `uoms` (`code`, `name`, `dimension`) SELECT 'pcs', 'Pieces', 'COUNT' WHERE NOT EXISTS (SELECT 1 FROM `uoms` WHERE `code` = 'pcs') AND EXISTS (SELECT 1 FROM `products`);--> statement-breakpoint
INSERT INTO `resources` (`code`, `name`, `kind`, `uom_id`, `description`, `has_lot`, `has_serial`, `product_id`, `active`)
SELECT CASE WHEN EXISTS (SELECT 1 FROM `resources` r WHERE r.`code` = p.`code`) THEN p.`code` || '-P' ELSE p.`code` END,
  p.`name`, 'PRODUCT', (SELECT `id` FROM `uoms` WHERE `code` = 'pcs'), '', p.`has_lot`, p.`has_serial`, p.`id`, p.`active`
FROM `products` p;--> statement-breakpoint
UPDATE `orders` SET `location` = 'Finished Good Stock' WHERE `status` = 'COMPLETED';--> statement-breakpoint
UPDATE `orders` SET `location` = COALESCE((
  SELECT e.`step_name` || COALESCE(' - ' || json_extract(e.`payload`, '$.machineName'), '')
  FROM `order_events` e WHERE e.`order_id` = `orders`.`id` AND e.`type` = 'STARTED' ORDER BY e.`id` DESC LIMIT 1
), 'Stock') WHERE `status` <> 'COMPLETED';
