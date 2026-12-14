-- MockMate AI — 0013_notifications: in-app notifications (Task 05, H-10).
-- Hand-written to match drizzle/schema.ts exactly.
-- MySQL 8 / MariaDB 10.4+ (XAMPP) compatible.
--
-- * `notifications.userId` → users(id) ON DELETE CASCADE: deleting a user
--   removes their notifications.
-- * `type` is a plain varchar validated in code (interview_completed,
--   role_changed, …) — same convention as interview_sessions.status, so
--   the code is the single source of truth for the legal set.
-- * `isRead` is a MySQL boolean (tinyint(1)), default 0 (unread). The
--   bell badge counts rows where isRead = 0.
-- * Both statements use CREATE TABLE IF NOT EXISTS — safe to re-run by hand.
--   (Single statement in this file, so no statement-breakpoint marker is
--   needed.)
CREATE TABLE IF NOT EXISTS `notifications` (
	`id` serial PRIMARY KEY NOT NULL,
	`userId` bigint unsigned NOT NULL,
	`type` varchar(64) NOT NULL,
	`title` varchar(255) NOT NULL,
	`body` text NOT NULL,
	`isRead` tinyint(1) NOT NULL DEFAULT 0,
	`createdAt` timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `notifications_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
