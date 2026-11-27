CREATE TABLE `lot_holds` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`resource_id` integer NOT NULL,
	`lot` text NOT NULL,
	`reason` text NOT NULL,
	`held_by` text,
	`held_at` text NOT NULL,
	`released_by` text,
	`released_at` text,
	FOREIGN KEY (`resource_id`) REFERENCES `resources`(`id`) ON UPDATE no action ON DELETE no action
);
