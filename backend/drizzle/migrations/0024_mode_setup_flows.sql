-- MockMate AI — 0024_mode_setup_flows: Coaching / Real Interview setup
-- forms (2026-12-21). Hand-written to match drizzle/schema.ts.
-- MySQL 8 / MariaDB 10.4+ (XAMPP).
-- The setup form filled before a session (mode, target job, position
-- level, language, skills, current job title, company, CV reference)
-- saves with the session in chat_conversations, so Sara's prompt,
-- History and the dashboard Recent sessions all read the same record.
-- Older rows stay NULL (session started without the setup form).
ALTER TABLE `chat_conversations` ADD `sessionMode` varchar(16);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `targetJob` varchar(255);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `positionLevel` varchar(32);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `sessionLanguage` varchar(32);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `sessionSkills` json;
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `currentJobTitle` varchar(255);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `company` varchar(255);
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `cvId` bigint;
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD CONSTRAINT `chat_conversations_cvId_cvs_id_fk` FOREIGN KEY (`cvId`) REFERENCES `cvs`(`id`) ON DELETE SET NULL;
