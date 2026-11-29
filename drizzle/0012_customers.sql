CREATE TABLE `device_ids` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`kind` text NOT NULL,
	`code` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_ids_code_unique` ON `device_ids` (`code`);--> statement-breakpoint
CREATE INDEX `device_ids_order_idx` ON `device_ids` (`order_id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`contact_name` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_code_unique` ON `customers` (`code`);--> statement-breakpoint
ALTER TABLE `orders` ADD `customer_id` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `tracking` text DEFAULT 'LOT' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `tracking` text DEFAULT 'LOT' NOT NULL;