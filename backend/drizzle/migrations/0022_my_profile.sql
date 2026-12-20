-- MockMate AI — 0022_my_profile: My Profile page sections (2026-12-20).
-- Hand-written to match drizzle/schema.ts. MySQL 8 / MariaDB 10.4+ (XAMPP).
-- * `user_profiles.country` / `industry` for Your details + Job search goals.
-- * `user_profiles.mentorMode` / `mentorLanguage` store Sara's default
--   mode and reply language (Mentor section; Practice page defaults).
-- Older rows stay NULL (shown as empty / not chosen yet).
ALTER TABLE `user_profiles` ADD `country` varchar(120);
--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `industry` varchar(255);
--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `mentorMode` varchar(32);
--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `mentorLanguage` varchar(32);
