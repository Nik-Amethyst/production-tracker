CREATE TABLE `lot_expiries` (
	`resource_id` integer NOT NULL,
	`lot` text NOT NULL,
	`expires_on` text NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lot_expiries_lot_idx` ON `lot_expiries` (`resource_id`,`lot`);--> statement-breakpoint
ALTER TABLE `orders` ADD `shelf_life_amount` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `shelf_life_unit` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `expires_on` text;--> statement-breakpoint
ALTER TABLE `products` ADD `shelf_life_amount` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `shelf_life_unit` text;--> statement-breakpoint
ALTER TABLE `resources` ADD `has_expiry` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `receipt_lines` ADD `expires_on` text;