-- MockMate AI — 0020_profile_dashboard: the /profile dashboard page.
-- Hand-written to match drizzle/schema.ts. MySQL 8 / MariaDB 10.4+ (XAMPP).
-- * `user_profiles` holds the optional profile details (one row per user,
--   created on first save); deleting a user cascades to it.
-- * `chat_conversations.inputMode` records voice / text / both for new
--   live-interview sessions; older rows stay NULL (shown as not recorded).
CREATE TABLE IF NOT EXISTS `user_profiles` (
	`userId` bigint unsigned NOT NULL,
	`phone` varchar(64),
	`city` varchar(120),
	`education` varchar(255),
	`experienceLevel` varchar(64),
	`targetRole` varchar(255),
	`skills` json,
	`linkedinUrl` varchar(512),
	`githubUrl` varchar(512),
	`portfolioUrl` varchar(512),
	`notificationsEnabled` tinyint(1) NOT NULL DEFAULT 1,
	`defaultCvId` bigint,
	`updatedAt` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`userId`),
	CONSTRAINT `user_profiles_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `inputMode` varchar(16);
