CREATE TABLE `customer_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`customer_id` integer NOT NULL,
	`case_ref` text NOT NULL,
	`due_date` text NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_orders_code_unique` ON `customer_orders` (`code`);--> statement-breakpoint
ALTER TABLE `orders` ADD `customer_order_id` integer REFERENCES customer_orders(id);--> statement-breakpoint
ALTER TABLE `orders` ADD `item_no` integer;