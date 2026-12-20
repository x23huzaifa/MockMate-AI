-- MockMate AI — 0021_practice_pages: Practice page job ad + focus.
-- Hand-written to match drizzle/schema.ts. MySQL 8 / MariaDB 10.4+ (XAMPP).
-- * `chat_conversations.jobDescription` stores the job ad pasted on the
--   Practice page so Sara tailors questions to that job.
-- * `chat_conversations.practiceFocus` stores the chosen practice focus.
-- Older rows stay NULL (no job ad / no focus).
ALTER TABLE `chat_conversations` ADD `jobDescription` text;
--> statement-breakpoint
ALTER TABLE `chat_conversations` ADD `practiceFocus` varchar(120);
