-- MockMate AI — 0023_profile_completion: required profile fields (2026-12-21).
-- Hand-written to match drizzle/schema.ts. MySQL 8 / MariaDB 10.4+ (XAMPP).
-- * `user_profiles.currentStatus` — student / employed / freelancer /
--   job-seeker (required for a complete profile).
-- * `user_profiles.currentPost` — which post, required when employed.
-- * `user_profiles.currentJobTitle` — optional.
-- Experience level already exists (0020) and becomes a dropdown in the UI.
-- Mentor columns (0022) stay for Practice-page defaults; only the
-- Mentor section UI was removed. Older rows stay NULL = incomplete.
ALTER TABLE `user_profiles` ADD `currentStatus` varchar(32);
--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `currentPost` varchar(255);
--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `currentJobTitle` varchar(255);
