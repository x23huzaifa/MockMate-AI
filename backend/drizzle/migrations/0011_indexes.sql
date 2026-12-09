-- MockMate AI — 0011_indexes: hot-path indexes (Task 05, M-B1).
--
-- Before this migration the schema had no indexes beyond primary keys
-- and uniques, so per-user lists and per-parent lookups full-scanned as
-- data grew. Each index below matches an `index()` definition added to
-- `drizzle/schema.ts` in the same change (names must stay in sync).
--
-- Two notes for reviewers:
-- - `interview_answers.questionId` and `answer_evaluations.answerId`
--   already carry UNIQUE indexes (`.unique()` on the column). The
--   explicit indexes here are redundant with those uniques; they are
--   included because the audit's M-B1 fix lists both columns explicitly.
-- - `audit_logs` has no plain `userId` column — its actor column is
--   `actorUserId`, so the composite index is (actorUserId, createdAt),
--   matching the admin "recent actions by actor" query pattern.
--
-- Safe to run on a populated database: CREATE INDEX does not delete or
-- rewrite rows. Re-running the file by hand will error on the duplicate
-- index name, as expected (drizzle-kit migrate runs it once).
CREATE INDEX `cvs_user_id_idx` ON `cvs` (`userId`);
--> statement-breakpoint
CREATE INDEX `interview_sessions_user_id_idx` ON `interview_sessions` (`userId`);
--> statement-breakpoint
CREATE INDEX `interview_questions_session_id_idx` ON `interview_questions` (`sessionId`);
--> statement-breakpoint
CREATE INDEX `interview_answers_question_id_idx` ON `interview_answers` (`questionId`);
--> statement-breakpoint
CREATE INDEX `answer_evaluations_answer_id_idx` ON `answer_evaluations` (`answerId`);
--> statement-breakpoint
CREATE INDEX `chat_conversations_user_id_idx` ON `chat_conversations` (`userId`);
--> statement-breakpoint
CREATE INDEX `chat_messages_conversation_id_idx` ON `chat_messages` (`conversationId`);
--> statement-breakpoint
CREATE INDEX `cv_documents_user_id_idx` ON `cv_documents` (`userId`);
--> statement-breakpoint
CREATE INDEX `audit_logs_actor_created_idx` ON `audit_logs` (`actorUserId`, `createdAt`);
--> statement-breakpoint
CREATE INDEX `practice_attempts_user_id_idx` ON `practice_attempts` (`userId`);
