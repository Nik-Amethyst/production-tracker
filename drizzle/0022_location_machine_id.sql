-- Orders in progress on a machine show the machine's ID in their location, not its name:
-- "3D Printing (SLM) - Metal printer A" becomes "3D Printing (SLM) - SLM-01".
UPDATE `orders`
SET `location` = substr(`location`, 1, instr(`location`, ' - ') - 1) || ' - ' ||
  (SELECT `code` FROM `machines` WHERE `machines`.`id` = `orders`.`machine_id`)
WHERE `machine_id` IS NOT NULL
  AND instr(`location`, ' - ') > 0
  AND EXISTS (SELECT 1 FROM `machines` WHERE `machines`.`id` = `orders`.`machine_id`);
