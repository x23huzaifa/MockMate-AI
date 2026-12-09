-- MockMate AI — 0012_email_verification: email verification + password-reset tokens (Task 05, H-5 / M-B11).
-- Hand-written to match drizzle/schema.ts exactly.
--
-- * `users.emailVerifiedAt` — NULL = unverified. New registrations stay
--   unverified until they click the emailed link; login is blocked while
--   this is NULL. The UPDATE below grandfathers every pre-existing row
--   (those accounts registered before verification existed) by stamping
--   them verified at migration time — nobody loses access.
-- * `password_reset_tokens` — single-use email tokens for password reset
--   AND email verification (see `purpose`). Only the SHA-256 hash of the
--   token is stored (server/lib/email.ts); a database leak alone can
--   never be used to reset a password or verify an email. Rows expire
--   (reset: 1 hour, verification: 24 hours) and are deleted after use.
--
-- STATEMENT SPLITTING: drizzle's migrator splits a migration file on
-- "statement-breakpoint" marker comments. Every statement below is separated
-- by one — do not remove them, or multi-statement files silently execute only
-- their first statement.
ALTER TABLE `users` ADD COLUMN `emailVerifiedAt` timestamp NULL;
--> statement-breakpoint
UPDATE `users` SET `emailVerifiedAt` = NOW() WHERE `emailVerifiedAt` IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `password_reset_tokens` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `userId` bigint unsigned NOT NULL,
  `tokenHash` varchar(64) NOT NULL,
  `purpose` enum('password_reset','email_verification') NOT NULL DEFAULT 'password_reset',
  `expiresAt` timestamp NOT NULL,
  `createdAt` timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT `password_reset_tokens_id` PRIMARY KEY(`id`),
  CONSTRAINT `password_reset_tokens_tokenHash_unique` UNIQUE(`tokenHash`),
  CONSTRAINT `password_reset_tokens_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE NO ACTION
);
