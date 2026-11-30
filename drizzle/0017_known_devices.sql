CREATE TABLE `known_devices` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`last_used_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `security_events_type_actor_at_idx` ON `security_events` (`type`,`actor`,`at`);--> statement-breakpoint
-- A portal account whose customer was deleted before deleting was refused (1 Dec review): no customer.
UPDATE `users` SET `customer_id` = NULL WHERE `role` = 'CUSTOMER' AND `customer_id` IS NOT NULL AND `customer_id` NOT IN (SELECT `id` FROM `customers`);
