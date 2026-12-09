-- MockMate AI — 0014_skill_gap_analyses: persist skill-gap analyses (Task 05, M-B22).
-- Hand-written to match drizzle/schema.ts exactly.
--
-- One row per POST /api/v1/skill-gap/analyze, so results survive a refresh
-- and past analyses are listable (GET /api/v1/skill-gap/analyses).
-- `cvIds` records WHICH CVs fed the skill union (the analyze request takes
-- an optional `cvIds` list; default = all of the user's CVs). `jobProfileId`
-- is nullable (analyses can target a free-text role). `results` is the exact
-- JSON the analyze endpoint returned (comparison + practice questions +
-- weekly plan + disclaimer).
-- Safe for existing users: brand-new table, no rows are altered or deleted.
CREATE TABLE IF NOT EXISTS `skill_gap_analyses` (
	`id` serial PRIMARY KEY NOT NULL,
	`userId` bigint unsigned NOT NULL,
	`jobProfileId` bigint unsigned,
	`cvIds` json,
	`results` json NOT NULL,
	`createdAt` timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `skill_gap_analyses_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `skill_gap_analyses_job_profile_fk` FOREIGN KEY (`jobProfileId`) REFERENCES `job_profiles`(`id`) ON DELETE SET NULL
);
