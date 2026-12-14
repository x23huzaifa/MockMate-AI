/**
 * Interview API (mounted at /api/v1/interviews, all endpoints require auth).
 *
 * - POST /            create a session (status `created`) + generate questions
 * - GET /             list my sessions (?status= filter)
 * - GET /:id          full detail: session + questions + answers + evaluations
 * - POST /:id/start   created → asking → awaiting_answer (returns Q1)
 * - POST /:id/answer  submit answer (awaiting_answer only) → evaluate →
 *                     awaiting_answer (next Q) or completed (last Q)
 * - POST /:id/pause   → paused        POST /:id/resume → awaiting_answer
 * - POST /:id/interrupt → interrupted (terminal)
 * - GET /:id/report   aggregated report — every number computed from rows
 *
 * Every :id endpoint returns 404 "Interview not found." for both missing
 * rows and other users' rows (no IDOR leak). Illegal state moves return
 * 409 via the state machine (server/lib/interviewState.ts).
 */
import { Router } from "express";
import type { Request, Response } from "express";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  answerEvaluations,
  cvs,
  interviewAnswers,
  interviewQuestions,
  interviewSessions,
  jobProfiles,
  users,
} from "../../drizzle/schema.js";
import type {
  AnswerEvaluation,
  Cv,
  InterviewAnswer,
  InterviewQuestion,
  InterviewSession,
  JobProfile,
} from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { ownsCv } from "../lib/cvFiles.js";
import { ownsJobProfile, ownsSession } from "../lib/interviewGuards.js";
import {
  assertTransition,
  isInterviewStatus,
  StateError,
  StaleStateError,
} from "../lib/interviewState.js";
import type { InterviewStatus } from "../lib/interviewState.js";
import {
  validateAnswerInput,
  validateInterviewCreateInput,
} from "../lib/interviewValidation.js";
import { safeGenerateQuestions } from "../ai/index.js";
import { computeSpeechMetrics, overallLabel } from "../lib/speechMetrics.js";
import {
  interviewAnswerLimiter,
  interviewCreateLimiter,
} from "../lib/rateLimit.js";
import {
  aiSemanticMean,
  publicRubric,
  publicSemanticScore,
} from "../lib/reportScores.js";
import { createNotification } from "../lib/notifications.js";
import { aiAssistLimiter } from "../lib/rateLimit.js";
import { activeProviderName } from "../ai/config.js";
import { AIError } from "../ai/errors.js";
import { chatReply } from "../ai/chatProvider.js";
import {
  discoverySystemPrompt,
  nextDiscoveryQuestion,
  parseGeminiDiscoveryReply,
  profileTextFromMessages,
  readyToSuggest,
  suggestJobsFromText,
  topUpSuggestions,
  validateDiscoveryInput,
  wantsSuggestions,
} from "../lib/jobDiscovery.js";
import { checkRoleCvCoherence } from "../lib/roleCoherence.js";
import {
  buildUserMemoryContext,
  loadCommunicationProfile,
} from "../lib/profileStore.js";
import {
  buildGreeting,
  buildInterviewerReply,
} from "../lib/conversation.js";
import type { FallbackReason } from "../ai/index.js";
import {
  buildCvSkillsMatrix,
  buildSessionMetrics,
  processTurnEvaluation,
  toTruncatedHistory,
} from "../ai/index.js";
import type { TurnEvaluationOutcome } from "../ai/index.js";
import type { QuestionCategory } from "../ai/types.js";

/**
 * Phase 3: cap on Gemini-generated follow-up questions per session, so an
 * adaptive interview cannot grow without bound. Counted as
 * questions.length - session.totalQuestions (follow-ups are inserted rows
 * beyond the count set at creation). When the cap is hit the fixed
 * pre-generated sequence resumes.
 */
const MAX_ADAPTIVE_FOLLOW_UPS = 3;

/**
 * Task 10 (issue #2): Gemini deadline for discovery replies. chatReply's
 * own default is 45s; discovery must not freeze the UI that long when
 * the fast template engine is available. 8s is enough for a healthy
 * free-tier call and short enough that a slow one falls back quickly.
 */
const DISCOVERY_GEMINI_TIMEOUT_MS = 8_000;

/** Friendly notice when the template engine filled in for a failed Gemini call. */
function aiNoticeFor(reason: FallbackReason): string | null {
  if (reason === "quota") {
    return "AI is busy, try again in a moment — continued with the built-in practice engine.";
  }
  if (reason !== null) {
    return "AI provider unavailable — continued with the built-in practice engine.";
  }
  return null;
}

/** Honest report footer describing which engine produced what. */
function methodNoteFor(providers: { questions: string; evaluations: string[] }): string {
  const evalSet = [...new Set(providers.evaluations)];
  const qLabel =
    providers.questions === "gemini"
      ? "Google Gemini"
      : "the local template-based engine";
  const eLabel =
    evalSet.length === 1 && evalSet[0] === "gemini"
      ? "Google Gemini"
      : evalSet.length === 1 && evalSet[0] === "template"
        ? "the local template-based heuristic"
        : "a mix of Google Gemini and the template-based heuristic";
  return (
    `Questions were generated by ${qLabel}; answers were evaluated by ${eLabel}. ` +
    `Scores are AI estimates for practice, not human judgment and not a hiring decision.`
  );
}

const router = Router();

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function parseIdParam(raw: string | string[]): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(s);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function findSession(id: number): Promise<InterviewSession | null> {
  const rows = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.id, id))
    .limit(1);
  return rows[0] ?? null;
}

async function findJobProfile(id: number): Promise<JobProfile | null> {
  const rows = await db
    .select()
    .from(jobProfiles)
    .where(eq(jobProfiles.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Task 09: target-role string for the greeting ("Frontend Developer at
 * Acme"). Only the linked profile the user owns is used; null otherwise.
 */
async function jobRoleFor(
  session: InterviewSession,
  userId: number | null
): Promise<string | null> {
  if (session.jobProfileId === null || userId === null) return null;
  const jp = await findJobProfile(session.jobProfileId);
  if (!jp || !ownsJobProfile(jp, userId)) return null;
  return (
    jp.title +
    (jp.company ? ` at ${jp.company}` : "") +
    (jp.description ? ` — ${jp.description}` : "")
  );
}

async function findCv(id: number): Promise<Cv | null> {
  const rows = await db.select().from(cvs).where(eq(cvs.id, id)).limit(1);
  return rows[0] ?? null;
}

async function getQuestions(sessionId: number): Promise<InterviewQuestion[]> {
  return db
    .select()
    .from(interviewQuestions)
    .where(eq(interviewQuestions.sessionId, sessionId))
    .orderBy(asc(interviewQuestions.orderIndex));
}

function statusOf(row: InterviewSession): InterviewStatus | null {
  return isInterviewStatus(row.status) ? row.status : null;
}

function toPublicSession(row: InterviewSession, jobRole: string | null = null) {
  return {
    id: row.id,
    jobProfileId: row.jobProfileId,
    cvId: row.cvId,
    /** Target role title ("Frontend Developer at Acme") — drives the greeting. */
    jobRole,
    interviewLanguage: row.interviewLanguage,
    responseLanguage: row.responseLanguage,
    feedbackLanguage: row.feedbackLanguage,
    evaluationLanguage: row.evaluationLanguage,
    status: row.status,
    currentQuestionIndex: row.currentQuestionIndex,
    totalQuestions: row.totalQuestions,
    /** Which engine generated the questions ("gemini" | "template"). */
    questionProvider: row.questionProvider ?? "template",
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toPublicQuestion(row: InterviewQuestion) {
  return {
    id: row.id,
    orderIndex: row.orderIndex,
    category: row.category,
    questionText: row.questionText,
    rubricHints: row.rubricHints ?? [],
  };
}

function toPublicAnswer(row: InterviewAnswer) {
  return {
    id: row.id,
    questionId: row.questionId,
    answerText: row.answerText,
    answeredAt: row.answeredAt,
  };
}

function toPublicEvaluation(row: AnswerEvaluation) {
  // Task 08 (N-1): the AI flag decides whether a semantic score exists.
  // Template rows (and legacy rows stored before Task 08 with a 5) never
  // present a semantic score.
  const isAiGenerated: boolean =
    row.scores.isAiGenerated ?? row.provider === "gemini";
  return {
    id: row.id,
    answerId: row.answerId,
    scores: {
      relevance: row.scores.relevance,
      depth: row.scores.depth,
      clarity: row.scores.clarity,
      structure: row.scores.structure,
    },
    overallScore: row.overallScore,
    feedbackText: row.feedbackText,
    strengths: row.strengths ?? [],
    improvements: row.improvements ?? [],
    /** Which engine produced this evaluation ("gemini" | "template"). */
    provider: row.provider ?? "template",
    /**
     * Phase 3: true only for a real AI evaluation. Persisted in the scores
     * JSON payload; falls back to the provider column on pre-rubric rows.
     */
    isAiGenerated,
    /** Phase 3: 1–10 semantic score — genuine AI rows only, else null. */
    semanticScore: publicSemanticScore(
      isAiGenerated,
      row.scores.semanticScore ?? null
    ),
    /** Phase 3: full rubric payload (null on pre-rubric rows). */
    rubric: publicRubric(isAiGenerated, row.scores.rubric ?? null),
    evaluatedAt: row.evaluatedAt,
  };
}

/**
 * Persist a status change after the state machine approves it.
 *
 * Task 05 (L-4): the UPDATE is guarded by `WHERE id = ? AND status = ?`
 * and the affected-row count is checked. The in-memory `session.status`
 * may be stale (a concurrent request already moved the row), so the
 * state-machine check alone cannot prove the move is still legal — the
 * DB row is the authority. Zero affected rows means the row moved
 * underneath us: fail with a StateError (→ 409) instead of asserting on
 * stale in-memory status and writing over the newer state.
 *
 * Exported for tests (server/routes/interviews.test.ts).
 */
export async function transitionTo(
  session: InterviewSession,
  to: InterviewStatus,
  extra: Partial<InterviewSession> = {}
): Promise<InterviewSession> {
  const from = statusOf(session);
  if (!from) throw new StateError(String(session.status), to);
  assertTransition(from, to);
  const result = await db
    .update(interviewSessions)
    .set({ status: to, ...extra })
    .where(
      and(
        eq(interviewSessions.id, session.id),
        eq(interviewSessions.status, from)
      )
    );
  // mysql2 update result: [ResultSetHeader, ...]; affectedRows is the count.
  const header = Array.isArray(result) ? (result[0] as unknown) : null;
  const affectedRows =
    header !== null &&
    typeof header === "object" &&
    "affectedRows" in header &&
    typeof (header as { affectedRows: unknown }).affectedRows === "number"
      ? (header as { affectedRows: number }).affectedRows
      : 1;
  if (affectedRows === 0) {
    throw new StaleStateError(from, to);
  }
  const updated = await findSession(session.id);
  if (!updated) throw new Error("Session vanished mid-transition.");
  return updated;
}

/** 404 for missing OR another user's session; null when the user is wrong. */
async function loadOwnedSession(
  req: Request,
  res: Response
): Promise<InterviewSession | null> {
  const userId = userIdOf(req);
  const id = parseIdParam(req.params.id);
  if (userId === null) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  if (id === null) {
    res.status(404).json({ error: "Interview not found." });
    return null;
  }
  const session = await findSession(id);
  if (!ownsSession(session, userId)) {
    res.status(404).json({ error: "Interview not found." });
    return null;
  }
  return session;
}

function cvSkillsOf(cv: Cv): string[] {
  const fields = cv.userCorrectedJson ?? cv.parsedJson;
  const skills = fields?.skills;
  return Array.isArray(skills) ? skills.filter((s) => typeof s === "string") : [];
}

/**
 * Task 05 (M-B21): condensed CV profile for template question
 * personalization — education entries + experience years, NOT raw CV
 * text (the same "skills matrix" idea Gemini mode receives). Returns
 * undefined when the CV carries neither, so the caller passes nothing
 * and the ranker falls back to requiredSkills/cvSkills/jobTitle.
 */
function cvProfileOf(cv: Cv):
  | { education: string[]; experienceYears: number | null }
  | undefined {
  const fields = cv.userCorrectedJson ?? cv.parsedJson;
  if (!fields) return undefined;
  const education = Array.isArray(fields.education)
    ? fields.education.filter(
        (e) => typeof e === "string" && e.trim().length > 0
      )
    : [];
  const experienceYears =
    typeof fields.experienceYears === "number"
      ? fields.experienceYears
      : null;
  if (education.length === 0 && experienceYears === null) return undefined;
  return { education, experienceYears };
}

// ---------------------------------------------------------------------------
// POST / — create a session + generate its questions (status: created)
// ---------------------------------------------------------------------------

router.post(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const checked = validateInterviewCreateInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    // Task 08 (H-2): 10 new interviews / hour / user. Checked AFTER
    // validation (invalid requests consume no quota) and BEFORE any
    // question generation, so a runaway client cannot burn Gemini quota.
    const createKey = `interviews:create:${userId}`;
    if (interviewCreateLimiter.isLimited(createKey)) {
      res.set(
        "Retry-After",
        String(interviewCreateLimiter.retryAfterSeconds(createKey))
      );
      res.status(429).json({
        error: "Too many interviews. Please wait a while before starting another.",
      });
      return;
    }
    interviewCreateLimiter.record(createKey);
    const v = checked.value;

    let jobTitle = "General";
    let requiredSkills: string[] = [];
    let jobDescription: string | undefined;
    if (v.jobProfileId !== null) {
      const jp = await findJobProfile(v.jobProfileId);
      if (!ownsJobProfile(jp, userId)) {
        res.status(404).json({ error: "Job profile not found." });
        return;
      }
      jobTitle = jp.title;
      requiredSkills = jp.requiredSkills ?? [];
      // M-B21: the profile description steers the template ranker the
      // way Gemini's full-context prompt is steered — its content words
      // join the ranking tokens. Gemini ignores the field (its prompt
      // block carries jobTitle/requiredSkills/cvSkills only), so the
      // Gemini path is unchanged.
      if (jp.description && jp.description.trim().length > 0) {
        jobDescription = jp.description;
      }
    }

    let cvSkills: string[] = [];
    let cvProfile:
      | { education: string[]; experienceYears: number | null }
      | undefined;
    if (v.cvId !== null) {
      const cv = await findCv(v.cvId);
      if (!ownsCv(cv, userId)) {
        res.status(404).json({ error: "CV not found." });
        return;
      }
      cvSkills = cvSkillsOf(cv);
      // M-B21: education / experienceYears steer the soft-question
      // picks (background intro, leadership/mentoring for seniors,
      // fast-learning for early career). Same note as above: Gemini
      // ignores the field.
      cvProfile = cvProfileOf(cv);
    }

    // Task 10 (issue #1): the role and the CV must agree. A programming
    // CV paired with a non-technical role (the reported Customer
    // Support + OOP-questions mismatch) is rejected with a clear
    // message instead of silently starting a confused interview.
    const coherence = checkRoleCvCoherence(jobTitle, cvSkills);
    if (!coherence.ok) {
      res.status(400).json({ error: coherence.reason });
      return;
    }

    const {
      result: generated,
      provider: questionProviderName,
      usedFallback: qFallback,
      fallbackReason: qFallbackReason,
    } = await safeGenerateQuestions({
      jobTitle,
      requiredSkills,
      cvSkills,
      jobDescription,
      cvProfile,
      count: v.questionCount,
      interviewLanguage: v.interviewLanguage,
      // Batch F: the user's communication profile shapes question
      // phrasing (tone, length). The default profile adds nothing.
      communicationProfile: await loadCommunicationProfile(userId),
    });
    if (generated.length === 0) {
      res.status(500).json({ error: "Could not generate questions." });
      return;
    }

    // Task 05 (M-B2): session + questions are created in ONE transaction
    // and the new id comes back from `$returningId()` — never by
    // re-selecting the newest row for this user. If the questions insert
    // fails, the session row rolls back with it: no orphan `created`
    // session with zero questions, and two concurrent creates can never
    // attach questions to each other's session.
    const sessionId = await db.transaction(async (tx) => {
      const sessionIds = await tx
        .insert(interviewSessions)
        .values({
          userId,
          jobProfileId: v.jobProfileId,
          cvId: v.cvId,
          interviewLanguage: v.interviewLanguage,
          responseLanguage: v.responseLanguage,
          feedbackLanguage: v.feedbackLanguage,
          evaluationLanguage: v.evaluationLanguage,
          status: "created",
          currentQuestionIndex: 0,
          totalQuestions: generated.length,
          questionProvider: questionProviderName,
        })
        .$returningId();
      const newId = sessionIds[0]?.id;
      if (typeof newId !== "number") {
        throw new Error("Session insert returned no id.");
      }
      await tx.insert(interviewQuestions).values(
        generated.map((q, i) => ({
          sessionId: newId,
          orderIndex: i,
          category: q.category,
          questionText: q.text,
          rubricHints: q.rubricHints,
        }))
      );
      return newId;
    });
    const session = await findSession(sessionId);
    if (!session) {
      res.status(500).json({ error: "Internal server error." });
      return;
    }

    const questions = await getQuestions(session.id);
    res.status(201).json({
      session: toPublicSession(session),
      questions: questions.map(toPublicQuestion),
      aiNotice: qFallback ? aiNoticeFor(qFallbackReason) : null,
    });
  })
);

// ---------------------------------------------------------------------------
// GET / — list my sessions (newest first, optional ?status= filter)
// ---------------------------------------------------------------------------

router.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const { status } = req.query;
    if (status !== undefined && !isInterviewStatus(status)) {
      res.status(400).json({
        error:
          "Invalid status filter. Valid: created, asking, awaiting_answer, evaluating, completed, paused, interrupted, failed.",
      });
      return;
    }
    const rows = await db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.userId, userId))
      .orderBy(desc(interviewSessions.createdAt));
    const filtered =
      status === undefined
        ? rows
        : rows.filter((r) => r.status === (status as string));
    res.status(200).json({ interviews: filtered.map((r) => toPublicSession(r)) });
  })
);

// ---------------------------------------------------------------------------
// POST /discover — conversational job discovery (Task 09 onboarding chat)
// ---------------------------------------------------------------------------
// FREE, adaptive, and open-ended by design (user correction 2026-11-07):
// the AI asks whatever is useful for the job at hand — goal, skills,
// strengths, weaknesses, experience, projects, work type, location,
// salary, languages, interests, future goals — follows up on what the
// user says, and asks what is missing. There is NO fixed question list.
// Gemini (when configured) asks one adaptive question at a time and
// returns suggestions as strict JSON; the template engine tracks covered
// topics and asks the next most useful one. Suggestions always come from
// the user's own words (or their CV) and are labelled as ideas for
// practice, never hiring predictions. Rate-limited 20/hour/user, checked
// AFTER validation (invalid requests consume no quota).

router.post(
  "/discover",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const checked = validateDiscoveryInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    const discoverKey = `interviews:discover:${userId}`;
    if (aiAssistLimiter.isLimited(discoverKey)) {
      res.set(
        "Retry-After",
        String(aiAssistLimiter.retryAfterSeconds(discoverKey))
      );
      res.status(429).json({
        error: "Too many discovery messages. Please wait a while before continuing.",
      });
      return;
    }
    aiAssistLimiter.record(discoverKey);

    const { messages, cvId } = checked.value;
    let profileText = profileTextFromMessages(messages);
    if (cvId !== null) {
      const cv = await findCv(cvId);
      if (!ownsCv(cv, userId)) {
        res.status(404).json({ error: "CV not found." });
        return;
      }
      const matrix = buildCvSkillsMatrix(
        cv.userCorrectedJson ?? cv.parsedJson
      );
      if (matrix) profileText = `${profileText}\n${matrix}`.trim();
    }

    // Gemini path: one adaptive reply, strict JSON. A malformed reply
    // falls back to its plain text (a genuine Gemini reply); an AI
    // failure (quota/config/network) falls through to the template
    // engine below — the chat never hard-fails.
    //
    // Task 10 (issue #2 — slowness): Gemini gets a SHORT deadline here
    // (8s), not chatReply's 45s default. On the free tier Gemini can
    // take 20–45s per call, and the user waited that long on every
    // discovery message. If Gemini has not answered in 8s, the fast
    // template engine answers immediately instead — labelled template
    // with usedFallback: true, never presented as Gemini. A slow
    // Gemini answer is not worth a frozen UI.
    if (activeProviderName() === "gemini") {
      try {
        const raw = await chatReply(
          [
            { role: "user", content: discoverySystemPrompt(profileText) },
            ...messages,
          ],
          { timeoutMs: DISCOVERY_GEMINI_TIMEOUT_MS }
        );
        const parsed = parseGeminiDiscoveryReply(raw);
        if (parsed) {
          res.status(200).json({
            reply: parsed.reply,
            // Issue #6: one recommendation is not a choice. If Gemini
            // named fewer than 3 jobs, top the list up from the same
            // CV/chat text with the keyword matcher (deduped).
            suggestions:
              parsed.suggestions === null
                ? null
                : topUpSuggestions(parsed.suggestions, profileText),
            done: parsed.done,
            provider: "gemini",
            usedFallback: false,
          });
          return;
        }
        res.status(200).json({
          reply: raw.slice(0, 1200),
          suggestions: null,
          done: false,
          provider: "gemini",
          usedFallback: false,
        });
        return;
      } catch (err) {
        if (!(err instanceof AIError)) throw err;
        // Fall through to the template engine (usedFallback: true).
        // The cause is logged server-side so the PC terminal shows
        // WHY Gemini did not answer (timeout / quota / config) instead
        // of silently looking like template mode.
        console.error(
          "[discover] Gemini did not answer, using template engine:",
          err.name,
          err.message
        );
      }
    }

    // Template path: adaptive topic engine + keyword job suggestions.
    // Task 10 (issues #1/#6): readiness is judged on the FULL profile
    // (chat + CV skills matrix), not on chat words alone — a user who
    // attached a CV already told us their skills. And an explicit
    // "That's enough — suggest jobs" is honoured immediately whenever
    // there is any usable profile, instead of asking another question.
    if (
      readyToSuggest(messages, profileText) ||
      (wantsSuggestions(messages) && profileText.trim().length > 0)
    ) {
      res.status(200).json({
        reply:
          "Based on what you've told me so far, here are a few jobs that could fit you. " +
          "Tap one to start practising for it — or tell me another job you have in mind.",
        suggestions: suggestJobsFromText(profileText),
        done: true,
        provider: "template",
        usedFallback: activeProviderName() === "gemini",
      });
      return;
    }
    const next = nextDiscoveryQuestion(messages, profileText);
    res.status(200).json({
      reply: next
        ? next.question
        : "Tell me a little more about yourself — what kind of work interests you?",
      suggestions: null,
      done: false,
      provider: "template",
      usedFallback: activeProviderName() === "gemini",
    });
  })
);

// ---------------------------------------------------------------------------
// GET /:id — full detail: session + questions, each with its answer (if any)
// ---------------------------------------------------------------------------

router.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(req, res);
    if (!session) return;

    const jobRole = await jobRoleFor(session, userIdOf(req));

    const questions = await getQuestions(session.id);
    const answers = await db
      .select()
      .from(interviewAnswers)
      .where(eq(interviewAnswers.sessionId, session.id));

    const answerByQuestion = new Map<number, InterviewAnswer>();
    for (const a of answers) answerByQuestion.set(a.questionId, a);

    const evalByAnswer = new Map<number, AnswerEvaluation>();
    if (answers.length > 0) {
      const evals = await db
        .select()
        .from(answerEvaluations)
        .where(
          inArray(
            answerEvaluations.answerId,
            answers.map((a) => a.id)
          )
        );
      for (const e of evals) evalByAnswer.set(e.answerId, e);
    }

    res.status(200).json({
      session: toPublicSession(session, jobRole),
      questions: questions.map((q) => {
        const answer = answerByQuestion.get(q.id) ?? null;
        const evaluation = answer
          ? (evalByAnswer.get(answer.id) ?? null)
          : null;
        return {
          ...toPublicQuestion(q),
          answer: answer ? toPublicAnswer(answer) : null,
          evaluation: evaluation ? toPublicEvaluation(evaluation) : null,
        };
      }),
    });
  })
);

// ---------------------------------------------------------------------------
// POST /:id/start — created → asking → awaiting_answer (returns Q1)
// ---------------------------------------------------------------------------

router.post(
  "/:id/start",
  requireAuth,
  asyncHandler(async (req, res) => {
    let session = await loadOwnedSession(req, res);
    if (!session) return;
    // Task 05 (L-16): an orphan session with zero questions must never
    // transition to `awaiting_answer` with `question: null` — that is a
    // dead end (`:id/answer` then 409s "No current question"). Check
    // BEFORE any transition, so the session keeps its `created` status
    // and the client gets a 409 with a clear message instead.
    const preQuestions = await getQuestions(session.id);
    if (preQuestions.length === 0) {
      res.status(409).json({
        error:
          "This interview has no questions. It could not be started — please create a new interview.",
      });
      return;
    }
    try {
      session = await transitionTo(session, "asking", { startedAt: new Date() });
      session = await transitionTo(session, "awaiting_answer");
    } catch (err) {
      if (err instanceof StateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
    const questions = await getQuestions(session.id);
    const first = questions[0] ?? null;
    // Task 09: greet before the first question — name + target role +
    // readiness check. Provider is the question engine that will run the
    // interview; the greeting text itself is deterministic.
    const userId = userIdOf(req);
    const jobRole = await jobRoleFor(session, userId);
    let candidateName = "";
    if (userId !== null) {
      const userRows = await db
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (userRows[0]) candidateName = userRows[0].name;
    }
    res.status(200).json({
      session: toPublicSession(session, jobRole),
      question: first ? toPublicQuestion(first) : null,
      greeting: buildGreeting({
        candidateName,
        jobRole: jobRole ?? undefined,
        provider:
          session.questionProvider === "gemini" ? "gemini" : "template",
      }),
    });
  })
);

// ---------------------------------------------------------------------------
// POST /:id/answer — submit an answer for the current question
// ---------------------------------------------------------------------------

router.post(
  "/:id/answer",
  requireAuth,
  asyncHandler(async (req, res) => {
    let session = await loadOwnedSession(req, res);
    if (!session) return;

    if (statusOf(session) !== "awaiting_answer") {
      res.status(409).json({
        error: "An answer can only be submitted while a question is awaiting an answer.",
      });
      return;
    }
    const checked = validateAnswerInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }
    // Captured once: narrowing does not survive into the transaction closure.
    const answerText = checked.value.answerText;

    // Task 08 (H-2): 60 answers / hour / user. Checked AFTER validation
    // and after the awaiting_answer state check (a 409/400 consumes no
    // quota), BEFORE the session moves to "evaluating" and any Gemini
    // call is made. Adaptive follow-ups, double-submit protection and
    // the transaction below are unaffected.
    const answerUserId = userIdOf(req);
    if (answerUserId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const answerKey = `interviews:answer:${answerUserId}`;
    if (interviewAnswerLimiter.isLimited(answerKey)) {
      res.set(
        "Retry-After",
        String(interviewAnswerLimiter.retryAfterSeconds(answerKey))
      );
      res.status(429).json({
        error: "Too many answers. Please wait a while before continuing.",
      });
      return;
    }
    interviewAnswerLimiter.record(answerKey);

    const questions = await getQuestions(session.id);
    const current = questions[session.currentQuestionIndex] ?? null;
    if (!current) {
      res.status(409).json({ error: "No current question for this session." });
      return;
    }

    try {
      session = await transitionTo(session, "evaluating");
    } catch (err) {
      if (err instanceof StateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }

    // --- Phase 3 context (token-efficient, user-scoped) -----------------
    // Role + CV Skills Matrix + recent turns + aggregated metrics. Every
    // read below is scoped to the authenticated user: the session itself
    // (loadOwnedSession), plus ownsJobProfile / ownsCv on the linked rows.
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    let candidateName = "";
    const userRows = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (userRows[0]) candidateName = userRows[0].name;

    let jobRole = "General";
    if (session.jobProfileId !== null) {
      const jp = await findJobProfile(session.jobProfileId);
      if (jp && ownsJobProfile(jp, userId)) {
        jobRole =
          jp.title +
          (jp.company ? ` at ${jp.company}` : "") +
          (jp.description ? ` — ${jp.description}` : "");
      }
    }

    let skillsMatrix = "";
    if (session.cvId !== null) {
      const cv = await findCv(session.cvId);
      if (cv && ownsCv(cv, userId)) {
        skillsMatrix = buildCvSkillsMatrix(
          cv.userCorrectedJson ?? cv.parsedJson
        );
      }
    }

    const priorAnswers = await db
      .select()
      .from(interviewAnswers)
      .where(eq(interviewAnswers.sessionId, session.id))
      .orderBy(asc(interviewAnswers.id));
    const priorEvals =
      priorAnswers.length > 0
        ? await db
            .select()
            .from(answerEvaluations)
            .where(
              inArray(
                answerEvaluations.answerId,
                priorAnswers.map((a) => a.id)
              )
            )
        : [];
    const evalByAnswerId = new Map(
      priorEvals.map((e) => [e.answerId, e] as const)
    );
    const questionById = new Map(questions.map((q) => [q.id, q] as const));
    const priorExchanges = priorAnswers
      .map((a) => {
        const q = questionById.get(a.questionId);
        if (!q) return null;
        return { questionText: q.questionText, answerText: a.answerText };
      })
      .filter(
        (x): x is { questionText: string; answerText: string } => x !== null
      );
    const truncatedHistory = toTruncatedHistory(priorExchanges);
    const priorScores = priorAnswers
      .map((a) => evalByAnswerId.get(a.id)?.overallScore)
      .filter((s): s is string => typeof s === "string")
      .map((s) => parseFloat(s))
      .filter((n) => Number.isFinite(n));
    const meanScore =
      priorScores.length > 0
        ? priorScores.reduce((a, b) => a + b, 0) / priorScores.length
        : null;
    const sessionMetrics = buildSessionMetrics(
      priorAnswers.length,
      questions.length,
      meanScore
    );

    // --- Phase 3 evaluation + turn decision (ONE Gemini call) -----------
    // Batch F: the user's communication profile (tone/length shape the
    // feedback fields) and memory context (remembered items + recent
    // practice as background) travel with the evaluation. Both are
    // loaded fresh per turn, so a profile edit applies immediately.
    const communicationProfile = await loadCommunicationProfile(userId);
    const memoryContext = await buildUserMemoryContext(userId);
    let outcome: TurnEvaluationOutcome;
    try {
      outcome = await processTurnEvaluation({
        question: current.questionText,
        category: current.category as QuestionCategory,
        answerText,
        rubricHints: current.rubricHints ?? [],
        jobRole,
        candidateName,
        skillsMatrix,
        truncatedHistory,
        sessionMetrics,
        responseLanguage: session.responseLanguage,
        feedbackLanguage: session.feedbackLanguage,
        evaluationLanguage: session.evaluationLanguage,
        communicationProfile,
        memoryContext: memoryContext || undefined,
      });
    } catch {
      // Programming error (not an AI failure — those fall back inside the
      // service): preserve the answer so it is not lost, then mark the
      // session failed, matching the pre-Phase-3 behaviour.
      try {
        await db.insert(interviewAnswers).values({
          questionId: current.id,
          sessionId: session.id,
          answerText,
        });
      } catch {
        // Duplicate: a concurrent submit already stored it — keep going.
      }
      // Task 05 (H-8): re-load the session row from the DB before the
      // error-path transition. The in-memory `session` is stale by now —
      // transitioning on it threw StateError and the request came back
      // 500 instead of a clean 503. Only mark `failed` when the row is
      // still `evaluating`; if another path already recovered it to
      // `awaiting_answer`, leave it there so the candidate can retry.
      // Whatever happens below, this path answers 503, never 500.
      const fresh = await findSession(session.id);
      if (fresh && statusOf(fresh) === "evaluating") {
        try {
          await transitionTo(fresh, "failed");
        } catch (err) {
          if (!(err instanceof StateError)) throw err;
          // Lost a race with another recovery path — the 503 below is
          // still the honest answer.
        }
        res.status(503).json({
          error:
            "Evaluation failed. The interview was marked as failed.",
        });
        return;
      }
      if (fresh && statusOf(fresh) === "awaiting_answer") {
        res.status(503).json({
          error:
            "Evaluation failed. Your answer was saved — please try submitting it again.",
        });
        return;
      }
      res.status(503).json({
        error: "Evaluation failed. Please try again in a moment.",
      });
      return;
    }
    const result = outcome.evaluation;
    const rubric = outcome.data;

    // --- Phase 3 decision -------------------------------------------------
    // Honored ONLY from a real AI evaluation. The template fallback's
    // decision fields mean "fixed sequence" (its failsafe completion rule
    // never cuts a template-mode session short).
    const adaptiveCount = questions.length - session.totalQuestions;
    const nextIndex = session.currentQuestionIndex + 1;
    let target: InterviewStatus;
    let adaptiveQuestion: { category: string; text: string } | null = null;
    if (outcome.isAiGenerated && rubric.shouldCompleteSession) {
      target = "completed";
    } else if (
      outcome.isAiGenerated &&
      rubric.adaptiveFollowUpQuestion.trim().length > 0 &&
      adaptiveCount < MAX_ADAPTIVE_FOLLOW_UPS
    ) {
      adaptiveQuestion = {
        category: current.category,
        text: rubric.adaptiveFollowUpQuestion.trim(),
      };
      target = "awaiting_answer";
    } else if (nextIndex < questions.length) {
      target = "awaiting_answer";
    } else {
      target = "completed";
    }
    // Pure state-machine check before any write lands.
    assertTransition("evaluating", target);

    // --- One transaction: answer + evaluation + follow-up + session -----
    // A double-submit hits UNIQUE(questionId) here and the whole
    // transaction rolls back — no orphan evaluation, no torn session.
    let written: {
      session: InterviewSession;
      answer: InterviewAnswer;
      evaluation: AnswerEvaluation | undefined;
      followUp: InterviewQuestion | null;
    };
    try {
      written = await db.transaction(async (tx) => {
        const answerIds = await tx
          .insert(interviewAnswers)
          .values({
            questionId: current.id,
            sessionId: session.id,
            answerText,
          })
          .$returningId();
        const answerId = answerIds[0].id;

        await tx.insert(answerEvaluations).values({
          answerId,
          scores: result.scores,
          overallScore: result.overallScore.toFixed(2),
          feedbackText: result.feedbackText,
          strengths: result.strengths,
          improvements: result.improvements,
          provider: outcome.isAiGenerated ? "gemini" : "template",
        });

        let followUp: InterviewQuestion | null = null;
        if (adaptiveQuestion) {
          // Shift the queued questions down one slot so the follow-up
          // becomes the next question without dropping any of them.
          await tx
            .update(interviewQuestions)
            .set({ orderIndex: sql`${interviewQuestions.orderIndex} + 1` })
            .where(
              and(
                eq(interviewQuestions.sessionId, session.id),
                gt(interviewQuestions.orderIndex, session.currentQuestionIndex)
              )
            );
          const followUpIds = await tx
            .insert(interviewQuestions)
            .values({
              sessionId: session.id,
              orderIndex: session.currentQuestionIndex + 1,
              category: adaptiveQuestion.category,
              questionText: adaptiveQuestion.text,
              rubricHints: [],
            })
            .$returningId();
          followUp =
            (
              await tx
                .select()
                .from(interviewQuestions)
                .where(eq(interviewQuestions.id, followUpIds[0].id))
                .limit(1)
            )[0] ?? null;
        }

        const targetIndex = adaptiveQuestion
          ? session.currentQuestionIndex + 1
          : nextIndex;
        await tx
          .update(interviewSessions)
          .set({
            status: target,
            currentQuestionIndex:
              target === "awaiting_answer"
                ? targetIndex
                : session.currentQuestionIndex,
            ...(target === "completed" ? { completedAt: new Date() } : {}),
            ...(adaptiveQuestion
              ? { totalQuestions: session.totalQuestions + 1 }
              : {}),
          })
          .where(eq(interviewSessions.id, session.id));

        const updatedSession = (
          await tx
            .select()
            .from(interviewSessions)
            .where(eq(interviewSessions.id, session.id))
            .limit(1)
        )[0];
        const answerRow = (
          await tx
            .select()
            .from(interviewAnswers)
            .where(eq(interviewAnswers.id, answerId))
            .limit(1)
        )[0];
        const evaluationRow = (
          await tx
            .select()
            .from(answerEvaluations)
            .where(eq(answerEvaluations.answerId, answerId))
            .limit(1)
        )[0];
        if (!updatedSession || !answerRow) {
          throw new Error("Turn transaction lost its rows.");
        }
        return {
          session: updatedSession,
          answer: answerRow,
          evaluation: evaluationRow,
          followUp,
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("Duplicate entry") || msg.includes("UNIQUE")) {
        // Double-submit: the first request already stored this answer.
        // If we still hold "evaluating", hand the turn back so the user can
        // retry; if the winner already advanced, leave its state alone.
        const fresh = await findSession(session.id);
        if (fresh && statusOf(fresh) === "evaluating") {
          try {
            await transitionTo(fresh, "awaiting_answer");
          } catch {
            // Best effort only — the 409 below is what matters.
          }
        }
        res.status(409).json({ error: "Answer already submitted for this question." });
        return;
      }
      throw err;
    }

    const aiNotice = outcome.usedFallback
      ? aiNoticeFor(outcome.fallbackReason)
      : null;
    const completed = written.session.status === "completed";
    let nextQuestion: InterviewQuestion | null = null;
    if (!completed) {
      if (written.followUp) {
        nextQuestion = written.followUp;
      } else {
        const refreshed = await getQuestions(session.id);
        nextQuestion =
          refreshed[written.session.currentQuestionIndex] ?? null;
      }
    }
    // Task 09: the interviewer's spoken reply to this answer, derived
    // from the rubric/evaluation this turn already produced — no second
    // LLM call. `provider` says which engine it came from; the reply
    // never quotes a score (Task 08, N-1).
    const interviewerReply = buildInterviewerReply({
      isAiGenerated: outcome.isAiGenerated,
      overallScore:
        written.evaluation?.overallScore != null
          ? parseFloat(written.evaluation.overallScore)
          : null,
      rubric: rubric ?? null,
      feedbackText: result.feedbackText,
      improvements: result.improvements ?? [],
      completed,
      adaptiveFollowUp: written.followUp !== null,
      candidateName: candidateName || undefined,
    });
    if (completed) {
      // Task 05 (H-10): tell the user their interview is done. Best
      // effort — a notification failure must never fail the answer
      // response, so the error is swallowed here (and inside the
      // helper for the email half).
      await createNotification(db, {
        userId,
        type: "interview_completed",
        title: "Interview completed",
        body:
          jobRole === "General"
            ? "Your mock interview is complete — view your report."
            : `Your mock interview for ${jobRole} is complete — view your report.`,
      }).catch(() => undefined);
    }
    res.status(200).json({
      session: toPublicSession(written.session),
      answer: toPublicAnswer(written.answer),
      evaluation: written.evaluation
        ? toPublicEvaluation(written.evaluation)
        : null,
      nextQuestion: nextQuestion ? toPublicQuestion(nextQuestion) : null,
      completed,
      /** True when the next question was generated adaptively (Gemini). */
      adaptiveFollowUp: written.followUp !== null,
      aiNotice,
      interviewerReply,
    });
  })
);

// ---------------------------------------------------------------------------
// POST /:id/pause | POST /:id/resume | POST /:id/interrupt
// ---------------------------------------------------------------------------

router.post(
  "/:id/pause",
  requireAuth,
  asyncHandler(async (req, res) => {
    let session = await loadOwnedSession(req, res);
    if (!session) return;
    try {
      session = await transitionTo(session, "paused");
    } catch (err) {
      if (err instanceof StateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
    res.status(200).json({ session: toPublicSession(session) });
  })
);

router.post(
  "/:id/resume",
  requireAuth,
  asyncHandler(async (req, res) => {
    let session = await loadOwnedSession(req, res);
    if (!session) return;
    try {
      session = await transitionTo(session, "awaiting_answer");
    } catch (err) {
      if (err instanceof StateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
    const questions = await getQuestions(session.id);
    const current = questions[session.currentQuestionIndex] ?? null;
    res.status(200).json({
      session: toPublicSession(session),
      question: current ? toPublicQuestion(current) : null,
    });
  })
);

router.post(
  "/:id/interrupt",
  requireAuth,
  asyncHandler(async (req, res) => {
    let session = await loadOwnedSession(req, res);
    if (!session) return;
    try {
      session = await transitionTo(session, "interrupted");
    } catch (err) {
      if (err instanceof StateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
    res.status(200).json({ session: toPublicSession(session) });
  })
);

// ---------------------------------------------------------------------------
// GET /:id/report — aggregated report; every number computed from stored rows
// ---------------------------------------------------------------------------

router.get(
  "/:id/report",
  requireAuth,
  asyncHandler(async (req, res) => {
    const session = await loadOwnedSession(req, res);
    if (!session) return;

    const questions = await getQuestions(session.id);
    const answers = await db
      .select()
      .from(interviewAnswers)
      .where(eq(interviewAnswers.sessionId, session.id));
    const answerByQuestion = new Map<number, InterviewAnswer>();
    for (const a of answers) answerByQuestion.set(a.questionId, a);

    const evalByAnswer = new Map<number, AnswerEvaluation>();
    if (answers.length > 0) {
      const evals = await db
        .select()
        .from(answerEvaluations)
        .where(
          inArray(
            answerEvaluations.answerId,
            answers.map((a) => a.id)
          )
        );
      for (const e of evals) evalByAnswer.set(e.answerId, e);
    }

    const perQuestion = questions.map((q) => {
      const answer = answerByQuestion.get(q.id) ?? null;
      const evaluation = answer ? (evalByAnswer.get(answer.id) ?? null) : null;
      // Task 08 (N-1): whether this row was genuinely AI-scored decides
      // if a semantic score is shown at all — template rows never do,
      // including legacy rows stored before Task 08 with a 5.
      const isAiGenerated: boolean = evaluation
        ? (evaluation.scores.isAiGenerated ??
          evaluation.provider === "gemini")
        : false;
      return {
        orderIndex: q.orderIndex,
        category: q.category,
        questionText: q.questionText,
        answerText: answer?.answerText ?? null,
        answeredAt: answer?.answeredAt ?? null,
        scores: evaluation?.scores ?? null,
        overallScore: evaluation?.overallScore ?? null,
        feedbackText: evaluation?.feedbackText ?? null,
        strengths: evaluation?.strengths ?? [],
        improvements: evaluation?.improvements ?? [],
        provider: evaluation?.provider ?? "template",
        /** Phase 3: true only for a real AI evaluation (see toPublicEvaluation). */
        isAiGenerated,
        /** Huru-style debrief: the full rubric when present (semanticScore nulled on template rows). */
        rubric: publicRubric(
          isAiGenerated,
          evaluation?.scores.rubric ?? null
        ),
        semanticScore: publicSemanticScore(
          isAiGenerated,
          evaluation?.scores.semanticScore ?? null
        ),
        /** Speech metrics computed from the answer text only (no audio/camera). */
        speech: answer?.answerText
          ? computeSpeechMetrics(answer.answerText)
          : null,
      };
    });

    const scored = perQuestion.filter(
      (p): p is typeof p & { scores: NonNullable<typeof p.scores> } =>
        p.scores !== null
    );
    const mean = (xs: number[]): number | null =>
      xs.length === 0
        ? null
        : Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100;

    const summary = {
      answered: answers.length,
      total: questions.length,
      overallMean: mean(
        scored.map((p) => parseFloat(String(p.overallScore ?? "0")))
      ),
      overallLabel: overallLabel(
        mean(scored.map((p) => parseFloat(String(p.overallScore ?? "0"))))
      ),
      /** Mean of the genuine AI rubric semantic scores (1–10); null when no AI-scored row exists. Template scores are excluded — see server/lib/reportScores.ts. */
      semanticMean: aiSemanticMean(perQuestion),
      dimensionMeans: {
        relevance: mean(scored.map((p) => p.scores.relevance)),
        depth: mean(scored.map((p) => p.scores.depth)),
        clarity: mean(scored.map((p) => p.scores.clarity)),
        structure: mean(scored.map((p) => p.scores.structure)),
      },
    };

    res.status(200).json({
      session: toPublicSession(session),
      summary,
      questions: perQuestion,
      providers: {
        questions: session.questionProvider ?? "template",
        evaluations: [...new Set(perQuestion.map((p) => p.provider))],
      },
      methodNote: methodNoteFor({
        questions: session.questionProvider ?? "template",
        evaluations: perQuestion.map((p) => p.provider),
      }),
    });
  })
);

export default router;
