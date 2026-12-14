-- 0019: signup collects first name and last name separately.
-- Adds firstName / lastName columns to users and backfills existing rows
-- by splitting the stored full `name` on the first space. `name` stays
-- as the joined display name used across the app.
ALTER TABLE `users` ADD `firstName` varchar(255) NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE `users` ADD `lastName` varchar(255) NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE `users`
SET
  `firstName` = SUBSTRING_INDEX(TRIM(`name`), ' ', 1),
  `lastName` = TRIM(SUBSTRING(TRIM(`name`), LENGTH(SUBSTRING_INDEX(TRIM(`name`), ' ', 1)) + 1));
