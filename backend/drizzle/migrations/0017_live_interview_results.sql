-- MockMate AI — 0017_live_interview_results: save the live interview end
-- screen (fix P0-2, 2026-11-29). Hand-written to match drizzle/schema.ts.
-- MySQL 8 / MariaDB 10.4+ (XAMPP) compatible.
-- One row per live-interview session (chat_conversations row). The UNIQUE
-- index on conversationId makes a repeated /finish update the same row.
-- Safe for existing users: brand-new table, no rows altered or deleted.
-- Statements are separated by drizzle statement-breakpoint marker lines.
CREATE TABLE IF NOT EXISTS `live_interview_results` (
	`id` serial PRIMARY KEY NOT NULL,
	`userId` bigint unsigned NOT NULL,
	`conversationId` bigint unsigned NOT NULL,
	`cvId` bigint unsigned,
	`targetRole` varchar(255) NOT NULL,
	`provider` varchar(16) NOT NULL,
	`result` json NOT NULL,
	`createdAt` timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updatedAt` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `live_interview_results_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `live_interview_results_conversation_fk` FOREIGN KEY (`conversationId`) REFERENCES `chat_conversations`(`id`) ON DELETE CASCADE,
	CONSTRAINT `live_interview_results_cv_fk` FOREIGN KEY (`cvId`) REFERENCES `cvs`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `live_interview_results_conversation_unique` ON `live_interview_results` (`conversationId`);
--> statement-breakpoint
CREATE INDEX `live_interview_results_user_id_idx` ON `live_interview_results` (`userId`);
