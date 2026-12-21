-- MockMate AI — 0024_mode_setup_flows: Coaching / Real Interview setup
-- forms (2026-12-21). Hand-written to match drizzle/schema.ts.
-- MySQL 8 / MariaDB 10.4+ (XAMPP).
-- The setup form filled before a session (mode, target job, position
-- level, language, skills, current job title, company, CV reference)
-- saves with the session in chat_conversations, so Sara's prompt,
-- History and the dashboard Recent sessions all read the same record.
-- Older rows stay NULL (session started without the setup form).
--
-- IDEMPOTENCY (fixed 2026-12-21 after a laptop failure): the first
-- version of this file added `cvId` as signed bigint and then tried to
-- add a foreign key to `cvs.id`, which is a serial (bigint UNSIGNED)
-- primary key. MySQL/MariaDB reject an FK between signed and unsigned
-- columns, so the FK statement failed AFTER the eight ADD COLUMN
-- statements had already committed (DDL auto-commits, the migrator's
-- transaction cannot roll it back). The migration was never recorded
-- in __drizzle_migrations, so re-running failed immediately with
-- "Duplicate column name 'sessionMode'".
-- This version is safe on both a fresh database and one where the
-- columns already exist: every ADD COLUMN and the FK are guarded by
-- information_schema checks inside a stored procedure (same pattern
-- as 0004_languages; MySQL 8 has no ADD COLUMN IF NOT EXISTS), and
-- `cvId` is bigint UNSIGNED to match `cvs.id`. An existing signed
-- `cvId` column is converted to unsigned before the FK is added.
DROP PROCEDURE IF EXISTS `sp_0024_add_setup_cols`;
--> statement-breakpoint
CREATE PROCEDURE `sp_0024_add_setup_cols`()
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'sessionMode'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `sessionMode` varchar(16);
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'targetJob'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `targetJob` varchar(255);
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'positionLevel'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `positionLevel` varchar(32);
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'sessionLanguage'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `sessionLanguage` varchar(32);
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'sessionSkills'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `sessionSkills` json;
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'currentJobTitle'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `currentJobTitle` varchar(255);
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'company'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `company` varchar(255);
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'cvId'
	) THEN
		ALTER TABLE `chat_conversations` ADD COLUMN `cvId` bigint unsigned;
	END IF;
	-- A cvId column left behind by the first version of this migration
	-- is signed bigint; convert it so the FK to cvs.id (serial =
	-- bigint unsigned) is accepted. No-op when already unsigned.
	IF EXISTS (
		SELECT 1 FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND COLUMN_NAME = 'cvId'
		  AND COLUMN_TYPE NOT LIKE '%unsigned%'
	) THEN
		ALTER TABLE `chat_conversations` MODIFY COLUMN `cvId` bigint unsigned;
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
		WHERE CONSTRAINT_SCHEMA = DATABASE()
		  AND TABLE_NAME = 'chat_conversations'
		  AND CONSTRAINT_NAME = 'chat_conversations_cvId_cvs_id_fk'
		  AND CONSTRAINT_TYPE = 'FOREIGN KEY'
	) THEN
		ALTER TABLE `chat_conversations` ADD CONSTRAINT `chat_conversations_cvId_cvs_id_fk` FOREIGN KEY (`cvId`) REFERENCES `cvs`(`id`) ON DELETE SET NULL;
	END IF;
END;
--> statement-breakpoint
CALL `sp_0024_add_setup_cols`();
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `sp_0024_add_setup_cols`;
