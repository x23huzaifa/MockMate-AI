-- MockMate AI — 0016_communication_profile_memory: Batch F (communication
-- profile + explicit user memory).
-- Hand-written to match drizzle/schema.ts exactly.
-- MySQL 8 / MariaDB 10.4+ (XAMPP) compatible.
-- * `user_communication_profiles.userId` → users(id) ON DELETE CASCADE
--   (one row per user, PK on userId — same pattern as
--   user_language_settings; absent row = defaults in code).
-- * `user_memory_items.userId` → users(id) ON DELETE CASCADE, indexed
--   on userId. Only user-authored items are stored here; session context
--   is derived at read time, never stored.
-- * Three statements: separated by statement-breakpoint markers —
--   without them, drizzle-kit's migrator may execute only the first
--   statement (the 0011 lesson, Batch E).
CREATE TABLE IF NOT EXISTS `user_communication_profiles` (
	`userId` bigint unsigned NOT NULL,
	`chatLanguage` varchar(32) NOT NULL DEFAULT 'en',
	`languageMix` varchar(16) NOT NULL DEFAULT 'single',
	`responseLength` varchar(16) NOT NULL DEFAULT 'balanced',
	`tone` varchar(16) NOT NULL DEFAULT 'friendly',
	`technicalDetail` varchar(16) NOT NULL DEFAULT 'balanced',
	`speechRate` decimal(3,2) NOT NULL DEFAULT 1.00,
	`preferredVoiceName` varchar(255) NULL,
	`updatedAt` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `user_communication_profiles_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	PRIMARY KEY (`userId`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_memory_items` (
	`id` serial PRIMARY KEY NOT NULL,
	`userId` bigint unsigned NOT NULL,
	`kind` varchar(32) NOT NULL,
	`title` varchar(255) NOT NULL,
	`content` text NOT NULL,
	`createdAt` timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updatedAt` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `user_memory_items_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `user_memory_items_user_id_idx` ON `user_memory_items` (`userId`);
