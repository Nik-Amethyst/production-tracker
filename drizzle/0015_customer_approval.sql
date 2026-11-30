ALTER TABLE `order_operations` ADD `needs_approval` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `stations` ADD `needs_approval` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- ADR-43: Design Review is where the surgeon approves the design. Existing databases get the flag
-- on that station and on the operations already copied from it, so waiting orders ask too.
UPDATE `stations` SET `needs_approval` = 1 WHERE `code` = 'DESIGN';--> statement-breakpoint
UPDATE `order_operations` SET `needs_approval` = 1 WHERE `station_id` IN (SELECT `id` FROM `stations` WHERE `code` = 'DESIGN');
