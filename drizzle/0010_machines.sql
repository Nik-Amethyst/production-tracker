CREATE TABLE `machines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`type_id` integer NOT NULL,
	`station_id` integer,
	`active` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`station_id`) REFERENCES `stations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `machines_code_unique` ON `machines` (`code`);--> statement-breakpoint
CREATE INDEX `machines_station_idx` ON `machines` (`station_id`);--> statement-breakpoint
ALTER TABLE `orders` ADD `machine_id` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `orders_machine_busy_idx` ON `orders` (`machine_id`) WHERE machine_id is not null;--> statement-breakpoint
ALTER TABLE `stations` ADD `capacity_mode` text DEFAULT 'FIXED' NOT NULL;--> statement-breakpoint
-- Data (ADR-34): each station gets one machine per unit of its capacity for every machine type its
-- product steps book, numbered per type across stations (CNC-01, CNC-02 …).
INSERT INTO `machines` (`code`, `name`, `type_id`, `station_id`)
  WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < 20),
  used AS (
    SELECT DISTINCT op.`station_id` AS station_id, r.`id` AS type_id
    FROM `sop_operation_resources` l
    JOIN `sop_operations` op ON op.`id` = l.`operation_id`
    JOIN `resources` r ON r.`id` = l.`resource_id` AND r.`kind` = 'MACHINE'
  ),
  units AS (
    SELECT u.type_id, u.station_id,
      ROW_NUMBER() OVER (PARTITION BY u.type_id ORDER BY s.`sort_order`, s.`id`, n.k) AS num
    FROM used u JOIN `stations` s ON s.`id` = u.station_id JOIN n ON n.k <= s.`capacity`
  )
  SELECT r.`code` || '-' || printf('%02d', units.num), r.`name` || ' ' || units.num, units.type_id, units.station_id
  FROM units JOIN `resources` r ON r.`id` = units.type_id
  ORDER BY units.station_id, units.type_id, units.num;--> statement-breakpoint
-- A station with exactly one machine type now counts its machines, which is the same number.
UPDATE `stations` SET `capacity_mode` = 'MACHINES'
  WHERE `id` IN (SELECT `station_id` FROM `machines` GROUP BY `station_id` HAVING COUNT(DISTINCT `type_id`) = 1);
