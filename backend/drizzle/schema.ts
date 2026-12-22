/**
 * Database tables (MySQL / MariaDB) described in TypeScript with Drizzle.
 * Every table the app uses is defined here; the SQL files in
 * drizzle/migrations create them (run: pnpm db:migrate).
 */
import {
  bigint,
  boolean,
  decimal,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Phase 0 schema: users only. Additional tables (profiles, CVs, job profiles,
 * interview sessions, questions, answers, evaluations) arrive with their
 * implementation phases, each with its own migration.
 */
export const users = mysqlTable("users", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  // Signup collects first/last name separately (migration 0019 backfills
  // these from `name` for existing rows). `name` stays as the joined
  // display name used across the app.
  firstName: varchar("firstName", { length: 255 }).notNull().default(""),
  lastName: varchar("lastName", { length: 255 }).notNull().default(""),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  role: varchar("role", { length: 32 }).notNull().default("user"),
  /**
   * Task 08 (H-1): session-revocation counter. Every JWT carries the
   * tokenVersion it was issued at; requireAuth rejects tokens whose
   * version no longer matches this column. Bumping the column (admin
   * role change, admin seeding/promotion) invalidates all previously
   * issued tokens for that user immediately. Default 0 for existing rows.
   */
  tokenVersion: int("tokenVersion").notNull().default(0),
  /**
   * Task 05 (H-5): email verification. NULL = unverified. New
   * registrations stay unverified until they click the emailed link;
   * login is blocked while this is NULL. Migration 0012 backfills
   * existing rows with NOW() — those accounts predate verification and
   * are grandfathered in as verified.
   */
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

/**
 * Profile dashboard details (migration 0020). One row per user; an absent
 * row means the user has not filled these optional fields yet. The account
 * identity itself (name/email) stays on `users`. `defaultCvId` points at
 * one of the user's uploaded CVs and is ownership-checked by the profile
 * API before it is saved (no FK: deleting that CV simply leaves a stale id
 * the API reports as no default).
 */
export const userProfiles = mysqlTable("user_profiles", {
  userId: bigint("userId", { mode: "number" })
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  phone: varchar("phone", { length: 64 }),
  country: varchar("country", { length: 120 }),
  city: varchar("city", { length: 120 }),
  education: varchar("education", { length: 255 }),
  experienceLevel: varchar("experienceLevel", { length: 64 }),
  targetRole: varchar("targetRole", { length: 255 }),
  industry: varchar("industry", { length: 255 }),
  // Legacy Sara defaults (migration 0022). The Mentor section was
  // removed from My Profile on 2026-12-21; saved values still seed the
  // Practice page defaults (coach / English when never saved).
  mentorMode: varchar("mentorMode", { length: 32 }),
  mentorLanguage: varchar("mentorLanguage", { length: 32 }),
  // Profile completion (migration 0023): current status/role is
  // required (student / employed / freelancer / job-seeker); when
  // employed, currentPost (which post) is required too. Current job
  // title is optional.
  currentStatus: varchar("currentStatus", { length: 32 }),
  currentPost: varchar("currentPost", { length: 255 }),
  currentJobTitle: varchar("currentJobTitle", { length: 255 }),
  skills: json("skills").$type<string[] | null>(),
  linkedinUrl: varchar("linkedinUrl", { length: 512 }),
  githubUrl: varchar("githubUrl", { length: 512 }),
  portfolioUrl: varchar("portfolioUrl", { length: 512 }),
  notificationsEnabled: boolean("notificationsEnabled")
    .notNull()
    .default(true),
  defaultCvId: bigint("defaultCvId", { mode: "number" }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type UserProfile = typeof userProfiles.$inferSelect;
export type NewUserProfile = typeof userProfiles.$inferInsert;

/**
 * Task 05 (H-5): single-use email tokens for password reset AND email
 * verification (distinguished by `purpose`). Only the SHA-256 hash of
 * the token is stored — see server/lib/email.ts (generateEmailToken).
 * Tokens expire (reset: 1 hour, verification: 24 hours) and are
 * deleted after use. A user may hold at most one live token per
 * purpose: issuing a new one deletes the old ones.
 */
export const passwordResetTokens = mysqlTable("password_reset_tokens", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  purpose: mysqlEnum("purpose", ["password_reset", "email_verification"])
    .notNull()
    .default("password_reset"),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type NewPasswordResetToken = typeof passwordResetTokens.$inferInsert;

/**
 * Phase B schema: CV uploads.
 *
 * `storedPath` is a server-side private path relative to the project root —
 * it is never exposed through the API (see toPublicCv in server/routes/cvs.ts)
 * and the directory is never served statically.
 * `parsedJson` holds the rules-based parser output (with an honest
 * confidence label); `userCorrectedJson` holds the user's reviewed/corrected
 * fields. Both are nullable: a failed parse stores nothing, never invented data.
 */
export const cvs = mysqlTable(
  "cvs",
  {
    id: serial("id").primaryKey(),
    userId: bigint("userId", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    originalFilename: varchar("originalFilename", { length: 255 }).notNull(),
    storedPath: varchar("storedPath", { length: 512 }).notNull(),
    mimeType: varchar("mimeType", { length: 100 }).notNull(),
    fileSize: int("fileSize").notNull(),
    status: mysqlEnum("status", ["uploaded", "processing", "ready", "failed"])
      .notNull()
      .default("uploaded"),
    parsedJson: json("parsedJson").$type<CvParsedPayload | null>(),
    userCorrectedJson: json("userCorrectedJson").$type<CvFields | null>(),
    errorMessage: varchar("errorMessage", { length: 1024 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  // Task 05 (M-B1): per-user CV list is the hot query (GET /api/v1/cvs).
  (t) => [index("cvs_user_id_idx").on(t.userId)]
);

export type Cv = typeof cvs.$inferSelect;
export type NewCv = typeof cvs.$inferInsert;

/** Extracted / corrected CV fields. Every scalar is nullable — unknown stays unknown. */
export interface CvFields {
  name: string | null;
  email: string | null;
  phone: string | null;
  skills: string[];
  education: string[];
  experienceYears: number | null;
}

/** Parser output: the fields plus an honest confidence label. */
export interface CvParsedPayload extends CvFields {
  confidence: "low" | "medium";
}

/**
 * Phase C schema: text-interview core loop.
 *
 * `job_profiles` — the role the user is practicing for (title/company/
 * description/required skills). Sessions optionally reference one.
 *
 * `interview_sessions` — one mock interview. `status` is a plain varchar;
 * the legal values are enforced by the server-side state machine
 * (server/lib/interviewState.ts), deliberately NOT by a DB enum, so the
 * machine is the single source of truth for transitions.
 * `currentQuestionIndex` points at the question awaiting an answer.
 *
 * `interview_questions` — the questions generated for a session, in
 * `orderIndex` order. `category` is one of
 * introduction|technical|behavioral|situational.
 *
 * `interview_answers` — exactly one row per question (UNIQUE on questionId).
 * `answerText` is the user's ORIGINAL answer, stored verbatim — no
 * normalization before storage.
 *
 * `answer_evaluations` — exactly one heuristic evaluation per answer.
 * `scores` is { relevance, depth, clarity, structure }, each 1–5.
 */
export const jobProfiles = mysqlTable("job_profiles", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 255 }).notNull(),
  company: varchar("company", { length: 255 }),
  description: text("description"),
  requiredSkills: json("requiredSkills").$type<string[] | null>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type JobProfile = typeof jobProfiles.$inferSelect;
export type NewJobProfile = typeof jobProfiles.$inferInsert;

export const interviewSessions = mysqlTable("interview_sessions", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  jobProfileId: bigint("jobProfileId", { mode: "number" }).references(
    () => jobProfiles.id,
    { onDelete: "set null" }
  ),
  cvId: bigint("cvId", { mode: "number" }).references(() => cvs.id, {
    onDelete: "set null",
  }),
  interviewLanguage: varchar("interviewLanguage", { length: 32 })
    .notNull()
    .default("en"),
  feedbackLanguage: varchar("feedbackLanguage", { length: 32 })
    .notNull()
    .default("en"),
  /**
   * Phase D: the remaining two of the four language settings, stored per
   * session. `responseLanguage` is what the candidate answered in (a promise,
   * not a lock — answers are stored verbatim regardless). `evaluationLanguage`
   * selects the rubric-keyword list used for relevance scoring.
   */
  responseLanguage: varchar("responseLanguage", { length: 32 })
    .notNull()
    .default("en"),
  evaluationLanguage: varchar("evaluationLanguage", { length: 32 })
    .notNull()
    .default("en"),
  status: varchar("status", { length: 32 }).notNull().default("created"),
  currentQuestionIndex: int("currentQuestionIndex").notNull().default(0),
  totalQuestions: int("totalQuestions").notNull(),
  startedAt: timestamp("startedAt"),
  completedAt: timestamp("completedAt"),
  /**
   * Which engine generated this session's questions: "gemini" | "template".
   * NULL = created before provider tracking (treat as "template").
   */
  questionProvider: varchar("questionProvider", { length: 16 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  // Task 05 (M-B1): session history / dashboard lists filter by user.
  (t) => [index("interview_sessions_user_id_idx").on(t.userId)]
);

export type InterviewSession = typeof interviewSessions.$inferSelect;
export type NewInterviewSession = typeof interviewSessions.$inferInsert;

export const interviewQuestions = mysqlTable("interview_questions", {
  id: serial("id").primaryKey(),
  sessionId: bigint("sessionId", { mode: "number" })
    .notNull()
    .references(() => interviewSessions.id, { onDelete: "cascade" }),
  orderIndex: int("orderIndex").notNull(),
  category: varchar("category", { length: 64 }).notNull(),
  questionText: text("questionText").notNull(),
  rubricHints: json("rubricHints").$type<string[] | null>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  // Task 05 (M-B1): questions are always fetched per session, in order.
  (t) => [index("interview_questions_session_id_idx").on(t.sessionId)]
);

export type InterviewQuestion = typeof interviewQuestions.$inferSelect;
export type NewInterviewQuestion = typeof interviewQuestions.$inferInsert;

export const interviewAnswers = mysqlTable("interview_answers", {
  id: serial("id").primaryKey(),
  questionId: bigint("questionId", { mode: "number" })
    .notNull()
    .references(() => interviewQuestions.id, { onDelete: "cascade" })
    .unique(),
  sessionId: bigint("sessionId", { mode: "number" })
    .notNull()
    .references(() => interviewSessions.id, { onDelete: "cascade" }),
  answerText: text("answerText").notNull(),
  answeredAt: timestamp("answeredAt").defaultNow().notNull(),
  },
  // Task 05 (M-B1): note — questionId already carries a UNIQUE index
  // (`.unique()` on the column), so this explicit index is redundant
  // with it; it is kept because the audit's M-B1 fix lists this column
  // explicitly and the extra index is harmless.
  (t) => [index("interview_answers_question_id_idx").on(t.questionId)]
);

export type InterviewAnswer = typeof interviewAnswers.$inferSelect;
export type NewInterviewAnswer = typeof interviewAnswers.$inferInsert;

/** Rubric dimensions for an answer evaluation — each scored 1–5. */
export interface EvaluationScores {
  relevance: number;
  depth: number;
  clarity: number;
  structure: number;
  /**
   * Phase 3: 1–10 semantic score from the Gemini rubric evaluation
   * (concept assimilation, not verbatim matching). Absent on rows evaluated
   * before the rubric. Task 08 (N-1): template evaluations MUST NOT carry
   * a semantic score — null, never the old hardcoded neutral 5 — because
   * the template engine makes no semantic judgment. Only genuine Gemini
   * evaluations (isAiGenerated: true) carry a number here.
   */
  semanticScore?: number | null;
  /**
   * Phase 3: full rubric payload, persisted inside the scores JSON so no
   * new column (and no migration) is needed. The `isAiGenerated` flag lives
   * here too, so the dashboard can label AI vs template fallback honestly.
   */
  rubric?: RubricEvaluation;
  /** True when a real AI evaluation produced this row; false for the template fallback. */
  isAiGenerated?: boolean;
}

/**
 * Phase 3 rubric evaluation — semantic, concept-based scoring from Gemini.
 * Persisted inside `answer_evaluations.scores` JSON (see EvaluationScores):
 * the four legacy 1–5 dimensions keep legacy reports working, while the
 * rubric carries the detail. The turn-decision fields (shouldCompleteSession
 * / adaptiveFollowUpQuestion) are NOT persisted here — they drive the turn
 * flow only (see server/ai/types.ts TurnRubric).
 */
export interface RubricEvaluation {
  /**
   * Score 1–10: core-concept assimilation, not verbatim matching.
   * Task 08 (N-1): null when the rubric came from the template failsafe —
   * the template engine makes no semantic judgment, so no number is
   * invented. Only genuine Gemini rubrics carry a number (enforced by
   * validateTurnRubric in server/ai/geminiProvider.ts).
   */
  semanticScore: number | null;
  /** Detailed validation of the technical claims in the answer. */
  technicalAccuracy: string;
  /** Critical rubric concepts the user omitted. */
  missingConcepts: string[];
  /** Vocabulary depth, language formulation, dialect clarity. */
  communicationFeedback: string;
  /** Constructive tips on how to elevate the response. */
  improvementSuggestions: string;
  /** The ideal model answer, for user training. */
  suggestedAnswer: string;
}

export const answerEvaluations = mysqlTable("answer_evaluations", {
  id: serial("id").primaryKey(),
  answerId: bigint("answerId", { mode: "number" })
    .notNull()
    .references(() => interviewAnswers.id, { onDelete: "cascade" })
    .unique(),
  scores: json("scores").$type<EvaluationScores>().notNull(),
  overallScore: decimal("overallScore", { precision: 3, scale: 2 }),
  feedbackText: text("feedbackText"),
  strengths: json("strengths").$type<string[] | null>(),
  improvements: json("improvements").$type<string[] | null>(),
  /**
   * Which engine produced this evaluation: "gemini" | "template".
   * NULL = evaluated before provider tracking (treat as "template").
   */
  provider: varchar("provider", { length: 16 }),
  evaluatedAt: timestamp("evaluatedAt").defaultNow().notNull(),
  },
  // Task 05 (M-B1): same note as interview_answers — answerId already
  // has a UNIQUE index; this explicit index is listed by the audit and
  // kept for completeness.
  (t) => [index("answer_evaluations_answer_id_idx").on(t.answerId)]
);

export type AnswerEvaluation = typeof answerEvaluations.$inferSelect;
export type NewAnswerEvaluation = typeof answerEvaluations.$inferInsert;

/**
 * Phase D schema: per-user language settings.
 *
 * The four settings (interview / response / feedback / evaluation language)
 * are persisted here per user as defaults for new sessions, AND copied onto
 * each interview_sessions row so a session's behavior never changes if the
 * user later edits their defaults. One row per user (PK on userId).
 */
export const userLanguageSettings = mysqlTable("user_language_settings", {
  userId: bigint("userId", { mode: "number" })
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  interviewLanguage: varchar("interviewLanguage", { length: 32 })
    .notNull()
    .default("en"),
  responseLanguage: varchar("responseLanguage", { length: 32 })
    .notNull()
    .default("en"),
  feedbackLanguage: varchar("feedbackLanguage", { length: 32 })
    .notNull()
    .default("en"),
  evaluationLanguage: varchar("evaluationLanguage", { length: 32 })
    .notNull()
    .default("en"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type UserLanguageSettings =
  typeof userLanguageSettings.$inferSelect;
export type NewUserLanguageSettings =
  typeof userLanguageSettings.$inferInsert;

/**
 * Batch F: per-user communication profile — how the AI should talk to
 * this user (chat language, language mixing, reply length, tone,
 * technical depth, TTS speed and voice). One row per user (PK on
 * userId), same pattern as userLanguageSettings. An absent row means
 * DEFAULT_COMMUNICATION_PROFILE (server/lib/communicationProfile.ts),
 * so nothing changes for a user who never opens the settings page.
 */
export const userCommunicationProfiles = mysqlTable(
  "user_communication_profiles",
  {
    userId: bigint("userId", { mode: "number" })
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    chatLanguage: varchar("chatLanguage", { length: 32 })
      .notNull()
      .default("en"),
    languageMix: varchar("languageMix", { length: 16 })
      .notNull()
      .default("single"),
    responseLength: varchar("responseLength", { length: 16 })
      .notNull()
      .default("balanced"),
    tone: varchar("tone", { length: 16 }).notNull().default("friendly"),
    technicalDetail: varchar("technicalDetail", { length: 16 })
      .notNull()
      .default("balanced"),
    speechRate: decimal("speechRate", { precision: 3, scale: 2 })
      .notNull()
      .default("1.00"),
    preferredVoiceName: varchar("preferredVoiceName", { length: 255 }),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  }
);

export type UserCommunicationProfile =
  typeof userCommunicationProfiles.$inferSelect;
export type NewUserCommunicationProfile =
  typeof userCommunicationProfiles.$inferInsert;

/** Allowed values for the communication-profile fields (validated in code). */
export const COMMUNICATION_CHAT_LANGUAGES = ["en", "ur", "roman-ur"] as const;
export const COMMUNICATION_LANGUAGE_MIXES = ["single", "mixed"] as const;
export const COMMUNICATION_RESPONSE_LENGTHS = [
  "short",
  "balanced",
  "detailed",
] as const;
export const COMMUNICATION_TONES = [
  "formal",
  "friendly",
  "professional",
  "encouraging",
] as const;
export const COMMUNICATION_TECHNICAL_DETAILS = [
  "simple",
  "balanced",
  "detailed",
] as const;

/**
 * Batch F: explicit long-term memory — things the user asked MockMate
 * to remember (a note, a preference, a fact, a goal). ONLY user-authored
 * items live here; nothing is auto-written by the app. Temporary and
 * session context (recent interviews, recent chats) is derived at read
 * time from the tables that already hold it — never stored as memory
 * rows. Deleting an item hard-deletes the row; there is no soft-delete
 * copy anywhere.
 */
export const userMemoryItems = mysqlTable(
  "user_memory_items",
  {
    id: serial("id").primaryKey(),
    userId: bigint("userId", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 32 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("user_memory_items_user_id_idx").on(t.userId)]
);

export type UserMemoryItem = typeof userMemoryItems.$inferSelect;
export type NewUserMemoryItem = typeof userMemoryItems.$inferInsert;

/** Allowed kinds for a memory item (validated in code). */
export const MEMORY_ITEM_KINDS = [
  "note",
  "preference",
  "fact",
  "goal",
] as const;

/**
 * Phase F schema: admin audit log + public contact messages.
 *
 * `audit_logs` records every admin mutation (who did what to whom, when).
 * `actorUserId` is nullable — NULL means the action came from the system
 * itself (or the actor's row was later deleted; ON DELETE SET NULL).
 * `targetId` is a string on purpose: targets are not always numeric rows.
 *
 * `contact_messages.status` is a plain varchar validated in code
 * (new|reviewed|archived), deliberately not a DB enum — same convention as
 * interview_sessions.status, so the code is the single source of truth.
 */
export const auditLogs = mysqlTable("audit_logs", {
  id: serial("id").primaryKey(),
  actorUserId: bigint("actorUserId", { mode: "number" }).references(
    () => users.id,
    { onDelete: "set null" }
  ),
  action: varchar("action", { length: 100 }).notNull(),
  targetType: varchar("targetType", { length: 64 }),
  targetId: varchar("targetId", { length: 64 }),
  metadata: json("metadata").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  // Task 05 (M-B1): admin audit views filter by actor + recency.
  (t) => [index("audit_logs_actor_created_idx").on(t.actorUserId, t.createdAt)]
);

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;

export const contactMessages = mysqlTable("contact_messages", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  email: varchar("email", { length: 255 }).notNull(),
  message: text("message").notNull(),
  status: varchar("status", { length: 32 }).notNull().default("new"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ContactMessage = typeof contactMessages.$inferSelect;
export type NewContactMessage = typeof contactMessages.$inferInsert;

/** Legal contact-message statuses — enforced in code, not by a DB enum. */
export const CONTACT_STATUSES = ["new", "reviewed", "archived"] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export function isContactStatus(value: unknown): value is ContactStatus {
  return (
    typeof value === "string" &&
    (CONTACT_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * AI career chat schema (Gemini).
 *
 * Conversations belong to exactly one user; messages belong to exactly one
 * conversation. Deleting a user cascades to their conversations and, through
 * them, to messages. The `role` column uses a DB enum (user|assistant) —
 * unlike status-style varchars, roles are a closed set the app never
 * extends at runtime.
 */
export const chatConversations = mysqlTable("chat_conversations", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull().default("New chat"),
  /** Live-interview input mode: "voice" | "text" | "both" (migration 0020). NULL on older rows. */
  inputMode: varchar("inputMode", { length: 16 }),
  /** Job ad pasted on the Practice page (migration 0021). NULL = none. */
  jobDescription: text("jobDescription"),
  /** Practice-page focus, e.g. "Screening interview" (migration 0021). */
  practiceFocus: varchar("practiceFocus", { length: 120 }),
  // Mode setup flows (migration 0024): the Coaching / Real Interview
  // form the candidate filled before this session started. NULL on
  // older rows and on sessions started without the setup form.
  sessionMode: varchar("sessionMode", { length: 16 }),
  targetJob: varchar("targetJob", { length: 255 }),
  positionLevel: varchar("positionLevel", { length: 32 }),
  sessionLanguage: varchar("sessionLanguage", { length: 32 }),
  sessionSkills: json("sessionSkills").$type<string[] | null>(),
  currentJobTitle: varchar("currentJobTitle", { length: 255 }),
  company: varchar("company", { length: 255 }),
  cvId: bigint("cvId", { mode: "number" }).references(() => cvs.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  // Task 05 (M-B1): conversation lists are per user.
  (t) => [index("chat_conversations_user_id_idx").on(t.userId)]
);

export type ChatConversation = typeof chatConversations.$inferSelect;
export type NewChatConversation = typeof chatConversations.$inferInsert;

export const chatMessages = mysqlTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    conversationId: bigint("conversationId", { mode: "number" })
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    role: mysqlEnum("role", ["user", "assistant"]).notNull(),
    content: text("content").notNull(),
    /**
     * Task 05 (H-6): client-supplied idempotency key for the send that
     * produced this reply (crypto.randomUUID per send, 36 chars; 128
     * leaves room for other clients). NULL for rows written before this
     * migration and for regenerate replies. Unique so a retried send can
     * never insert a second assistant reply — a repeat returns the stored
     * row instead. MySQL unique indexes allow many NULLs, so old rows are
     * unaffected. Stored on the assistant row only: the user row is
     * rolled back on AI failure, so the key must live on the reply.
     */
    idempotencyKey: varchar("idempotencyKey", { length: 128 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("chat_messages_idempotencyKey_unique").on(
      table.idempotencyKey
    ),
    // Task 05 (M-B1): message history is always fetched per conversation.
    index("chat_messages_conversation_id_idx").on(table.conversationId),
  ]
);

export type ChatMessage = typeof chatMessages.$inferSelect;
export type NewChatMessage = typeof chatMessages.$inferInsert;

/** AI engine labels stored on interview/evaluation rows. */
export const AI_PROVIDERS = ["gemini", "template"] as const;
export type AIProviderLabel = (typeof AI_PROVIDERS)[number];

export function isAIProviderLabel(value: unknown): value is AIProviderLabel {
  return (
    typeof value === "string" &&
    (AI_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Phase 3 — AI CV Builder.
 *
 * `cv_documents` — a user-built CV (not an uploaded file): structured
 * content as JSON plus the chosen template. One row per saved document;
 * drafts are just rows the user keeps editing.
 */
export type CvBuilderTemplate = "modern" | "minimal" | "professional";

export interface CvBuilderEducation {
  school: string;
  degree: string;
  years: string;
}

export interface CvBuilderProject {
  name: string;
  description: string;
}

export interface CvBuilderExperience {
  title: string;
  company: string;
  years: string;
  details: string;
}

export interface CvBuilderContent {
  fullName: string;
  email: string;
  phone: string;
  headline: string;
  summary: string;
  targetRole: string;
  education: CvBuilderEducation[];
  skills: string[];
  projects: CvBuilderProject[];
  experience: CvBuilderExperience[];
  certifications: string[];
  languages: string[];
  // Added 2026-11-29 — all optional, stored inside the same JSON column,
  // so old documents still load and NO migration is needed.
  /** City / address line copied from the CV header (or typed). */
  address?: string;
  /** Small JPEG/PNG data URL (resized in the browser), "" = no photo. */
  photo?: string;
  photoShape?: CvPhotoShape;
  /** Uploaded CV this document was auto-filled from (never overwritten). */
  sourceCvId?: number;
}

export type CvPhotoShape = "square" | "rounded" | "circle";

export const cvDocuments = mysqlTable("cv_documents", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull().default("Untitled CV"),
  template: varchar("template", { length: 32 })
    .notNull()
    .default("modern"),
  content: json("content").$type<CvBuilderContent | null>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  // Task 05 (M-B1): CV Builder document lists are per user.
  (t) => [index("cv_documents_user_id_idx").on(t.userId)]
);

export type CvDocument = typeof cvDocuments.$inferSelect;
export type NewCvDocument = typeof cvDocuments.$inferInsert;

/**
 * Phase 3 — English communication practice.
 *
 * `practice_attempts` — one submitted exercise: the prompt, what the user
 * wrote, and the feedback that was given (with the engine that produced it).
 * History and improvement trends are computed from these rows — never
 * fabricated.
 */
export type PracticeExerciseType =
  | "introduction"
  | "grammar"
  | "sentence"
  | "vocabulary";

export interface PracticeFeedback {
  /** Engine that produced the feedback — shown honestly in the UI. */
  provider: "gemini" | "template";
  corrections: string[];
  improvedVersion: string | null;
  tips: string[];
}

export const practiceAttempts = mysqlTable("practice_attempts", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  exerciseType: varchar("exerciseType", { length: 32 }).notNull(),
  prompt: text("prompt").notNull(),
  userText: text("userText").notNull(),
  feedback: json("feedback").$type<PracticeFeedback | null>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  // Task 05 (M-B1): practice history / trends are per user.
  (t) => [index("practice_attempts_user_id_idx").on(t.userId)]
);

export type PracticeAttempt = typeof practiceAttempts.$inferSelect;
export type NewPracticeAttempt = typeof practiceAttempts.$inferInsert;

/**
 * Task 05 (H-10) schema: in-app notifications.
 *
 * One row per event worth telling a user about (interview completed, role
 * changed, …). `type` is a plain varchar validated in code — the set of
 * types grows as new events are added, same convention as
 * interview_sessions.status. Rows are per-user; deleting a user cascades.
 * `isRead` starts false; the bell badge counts unread rows. Email delivery
 * (if any) is best-effort and lives in server/lib/notifications.ts — the
 * row itself is the notification of record.
 */
export const notifications = mysqlTable("notifications", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 64 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  body: text("body").notNull(),
  isRead: boolean("isRead").notNull().default(false),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

/** Notification types created by the server (see server/lib/notifications.ts). */
export const NOTIFICATION_TYPES = [
  "interview_completed",
  "role_changed",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export function isNotificationType(
  value: unknown
): value is NotificationType {
  return (
    typeof value === "string" &&
    (NOTIFICATION_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Task 05 (M-B22) — persisted skill-gap analyses (migration
 * 0014_skill_gap_analyses).
 *
 * One row per POST /api/v1/skill-gap/analyze, so results survive a
 * refresh and the user can re-open past analyses (GET /analyses).
 * `cvIds` records WHICH CVs fed the skill union (the analyze request
 * takes an optional `cvIds` list; default = all of the user's CVs).
 * `jobProfileId` is nullable (analyses can target a free-text role).
 * `results` is the exact JSON the analyze endpoint returned
 * (comparison + practice questions + weekly plan + disclaimer).
 */
export interface SkillGapAnalysisResults {
  targetRole: string;
  comparison: Array<{
    skill: string;
    status: "demonstrated" | "needs-evidence" | "missing";
  }>;
  practiceQuestions: Record<string, string[]>;
  practiceQuestionsNote: string;
  /** Same shape as server/ai/types.ts SkillPlanWeek (kept inline so the
   * schema layer does not import from the server AI layer). */
  weeklyPlan: Array<{ week: number; focus: string; actions: string[] }>;
  planProvider: "gemini" | "template";
  disclaimer: string;
}

export const skillGapAnalyses = mysqlTable("skill_gap_analyses", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number" })
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  jobProfileId: bigint("jobProfileId", { mode: "number" }).references(
    () => jobProfiles.id,
    { onDelete: "set null" }
  ),
  cvIds: json("cvIds").$type<number[] | null>(),
  results: json("results").$type<SkillGapAnalysisResults>().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type SkillGapAnalysis = typeof skillGapAnalyses.$inferSelect;
export type NewSkillGapAnalysis = typeof skillGapAnalyses.$inferInsert;

/**
 * Saved end-screen result of one live interview (fix P0-2, 2026-11-29).
 *
 * Before this table the /finish result (target role, jobs, skill gap) was
 * computed, shown once and lost. One row per live-interview session:
 * `conversationId` is UNIQUE, so calling /finish again updates the same
 * row instead of adding a duplicate. `result` is the exact JSON /finish
 * returned. Deleting the user or the session deletes the row; deleting
 * the CV keeps the result (cvId → NULL).
 */
export interface LiveInterviewResultJson {
  targetRole: string;
  jobs: Array<{
    title: string;
    reason: string;
    haveSkills: string[];
    learnSkills: string[];
    matchPercent?: number | null;
  }>;
  skillGap: Array<{ skill: string; status: "on-cv" | "shown-in-interview" | "missing"; tip?: string }>;
  provider: "gemini" | "template";
  disclaimer: string;
  /** Counted from the candidate's transcript text only (no audio). */
  speech?: {
    answerCount: number;
    wordCount: number;
    fillerCount: number;
    fillerPer100Words: number;
    /** Added 2026-11-29. Optional so results saved before then still read. */
    avgWordsPerAnswer?: number;
    hedgingCount?: number;
    /** Story answers with all four STAR parts / story answers checked. */
    starFull?: number;
    starChecked?: number;
    /** From browser-measured speaking time only; null = not measured. */
    wordsPerMinute?: number | null;
  };
  /** Mode the session ran in (added 2026-11-29; older results: none). */
  mode?: "coach" | "job" | "real" | "teach" | "friend";
  /** Real-interview + friend modes: mistakes from his own English answers. */
  englishCheck?: {
    items: Array<{ kind: "tense" | "word" | "sentence" | "filler"; said: string; better: string; why: string }>;
    source: "gemini" | "template";
    checkedAnswers: number;
    skippedUrdu: number;
  };
  /** English Spoken end guidance (2026-12-21): weak areas + daily plan. */
  englishGuidance?: { weakAreas: string[]; plan: string[] };
  /** One entry per real answer (added 2026-11-29). */
  answerFeedback?: Array<{
    n: number;
    question: string;
    answer: string;
    words: number;
    fillers: number;
    starScore: number;
    starMissing: Array<"situation" | "task" | "action" | "result">;
    good: string;
    improve: string;
    betterLine?: string;
    source: "gemini" | "template";
  }>;
  /**
   * How long the session ran, in seconds (2026-12-21 result redesign):
   * session start (chat_conversations.createdAt) to finish. Stored in
   * the result JSON, so no new column/migration. Older results: absent.
   */
  durationSeconds?: number | null;
}

export const liveInterviewResults = mysqlTable(
  "live_interview_results",
  {
    id: serial("id").primaryKey(),
    userId: bigint("userId", { mode: "number" })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: bigint("conversationId", { mode: "number" })
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    cvId: bigint("cvId", { mode: "number" }).references(() => cvs.id, {
      onDelete: "set null",
    }),
    targetRole: varchar("targetRole", { length: 255 }).notNull(),
    provider: varchar("provider", { length: 16 }).notNull(),
    result: json("result").$type<LiveInterviewResultJson>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    uniqueIndex("live_interview_results_conversation_unique").on(t.conversationId),
    index("live_interview_results_user_id_idx").on(t.userId),
  ]
);

export type LiveInterviewResult = typeof liveInterviewResults.$inferSelect;
export type NewLiveInterviewResult = typeof liveInterviewResults.$inferInsert;
