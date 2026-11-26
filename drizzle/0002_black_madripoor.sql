CREATE TABLE `purchase_receipts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`supplier` text NOT NULL,
	`supplier_ref` text DEFAULT '' NOT NULL,
	`received_date` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`posted_at` text,
	`posted_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_receipts_code_unique` ON `purchase_receipts` (`code`);--> statement-breakpoint
CREATE INDEX `purchase_receipts_status_idx` ON `purchase_receipts` (`status`);--> statement-breakpoint
CREATE TABLE `receipt_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`receipt_id` integer NOT NULL,
	`resource_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`uom_id` integer NOT NULL,
	`lot` text DEFAULT '' NOT NULL,
	`stock_quantity` real,
	FOREIGN KEY (`receipt_id`) REFERENCES `purchase_receipts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `receipt_lines_receipt_idx` ON `receipt_lines` (`receipt_id`);--> statement-breakpoint
-- New tables mean the demo data is stale (opening stock now arrives as receipts): drop the seeded
-- marker so SEED_MODE=if-empty reseeds.
DELETE FROM `app_meta`;
