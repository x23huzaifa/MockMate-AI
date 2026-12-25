/**
 * Live interview API (mounted at /api/v1/live-interview, auth required).
 *
 * - GET  /status                → { provider: "gemini"|"template", model, live }
 * - POST /sessions              → { cvId } → { sessionId, candidateName }
 *                                 (CV must be the caller's and parsed)
 * - GET  /sessions/:id          → { sessionId, turns[], finished, full }
 *                                 (resume after a page refresh; own row only)
 * - POST /sessions/:id/turn     → { content, cvId, urduVoice? } →
 *                                 text/event-stream:
 *                                   event: meta  {provider}
 *                                   event: delta {text}        (many)
 *                                   event: replace {text}      (Hindi-script
 *                                     reply swapped for a safe line)
 *                                   event: done  {ended, language, questionNumber}
 *                                   event: error {error, code, sessionClosed}
 *                                 Empty content = the opening turn (only
 *                                 allowed when the session has no turns).
 *                                 409 INTERVIEW_FINISHED once /finish saved a result.
 * - POST /sessions/:id/finish   → { cvId, timing? } → { targetRole, jobs[],
 *                                 skillGap[], provider, disclaimer, speech,
 *                                 answerFeedback[], resultId, saved }
 *                                 The result is SAVED to live_interview_results
 *                                 (one row per session; calling finish again
 *                                 updates that row, never duplicates it).
 * - POST /cv-insights           → { cvId } → same shape as finish, from the
 *                                 CV alone (no interview; not saved)
 * - GET  /results               → { results: summary[] } (own rows, newest first)
 * - GET  /results/:id           → { result } full saved end screen (own row only)
 *
 * The live VOICE call runs over a WebSocket (server/routes/liveVoice.ts)
 * and saves its turns into the same session; /turn is the text fallback.
 *
 * No submit button in the UI: the browser auto-sends after a silence.
 * No mid-interview feedback: the interviewer prompt forbids it.
 * Template mode (no Gemini key) is labelled honestly via `provider`.
 * Every :id route answers 404 for missing / other user's / non-live rows.
 */
import { textHasSkill } from "../lib/skillMatch.js";
import { Router } from "express";
import type { Request, Response } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { ownsCv } from "../lib/cvFiles.js";
import { buildCvSkillsMatrix } from "../ai/evaluationService.js";
import { isGeminiConfigured, resolveAiConfig } from "../ai/config.js";
import { AIConfigError, AIError, AIQuotaExceededError } from "../ai/errors.js";
import {
  analyzeSkillGapRaw,
  streamInterviewerReply,
} from "../ai/liveInterviewProvider.js";
import {
  LIVE_MAX_TURNS,
  LIVE_TITLE_PREFIX,
  coachModeFromTitle,
  targetRoleFromTitle,
  cleanJobDescription,
  cleanPracticeFocus,
  cleanSessionSkills,
  cleanSetupLine,
  cleanTargetRole,
  parseEnglishLevel,
  parseEnglishTopic,
  parsePositionLevel,
  parseSessionLanguage,
  setupOfSession,
  parseCoachMode,
  sessionTitle,
  type CoachMode,
  buildChatContents,
  buildInterviewTopics,
  buildLocalQuestionPlan,
  buildQuestionPlan,
  buildSkillGapPrompt,
  detectTurnLanguage,
  buildTextSystemInstruction,
  candidateFirstName,
  countInterviewerTurns,
  createEndMarkerFilter,
  inferTargetRole,
  interviewPhase,
  groundJobs,
  jobRecommendations,
  mergeJobs,
  LIVE_JOB_LIMIT,
  parseGeminiSkillGap,
  replyLanguage,
  requiredSkillsForRole,
  skillsMentioned,
  stripEndMarker,
  templateInterviewerReply,
  toLiveTurns,
  urduShare,
  validateTurnInput,
  type LiveTurn,
} from "../lib/liveInterview.js";
import * as store from "../lib/liveInterviewStore.js";
import type { CvFields, LiveInterviewResult, LiveInterviewResultJson } from "../../drizzle/schema.js";
import { computeSpeechMetrics } from "../lib/speechMetrics.js";
import {
  answerPairs,
  buildAnswerFeedback,
  mergeFeedback,
  parseGeminiFeedback,
  parseSpokenTiming,
  wordsPerMinute,
  type SpokenTiming,
} from "../lib/answerFeedback.js";
import { SCRIPT_FALLBACK, hasDevanagari } from "../lib/templateCoach.js";
import { devanagariToUrdu } from "../../../shared/urduScript.js";
import { parseGeminiEnglishCheck, quickEnglishTip, templateEnglishCheck, type EnglishCheckResult } from "../lib/englishCheck.js";

const router = Router();

/** 150 interviewer turns per hour per user (~15 full interviews). */
export const liveInterviewLimiter = createRateLimiter(150, 60 * 60 * 1000);

export const LIVE_SKILL_GAP_DISCLAIMER =
  "A skill marked missing only means it was not on your CV or shown in this interview — it does not mean you lack it.";

export type SkillGapStatus = "on-cv" | "shown-in-interview" | "missing";
export interface SkillGapItem {
  skill: string;
  status: SkillGapStatus;
  /** One concrete next step for a missing skill (AI analysis only). */
  tip?: string;
}

/** Pure: classify each required skill against CV skills + interview evidence. */
export function classifySkills(
  required: string[],
  cvSkills: string[],
  shown: string[],
  tips: Record<string, string> = {}
): SkillGapItem[] {
  // Whole-word match against the CV skill list ("Node" / "nodejs" on the
  // CV counts for "Node.js"), exact match for the interview evidence.
  const cvText = cvSkills.join(" , ");
  const ev = new Set(shown.map((s) => s.toLowerCase()));
  const rank: Record<SkillGapStatus, number> = {
    missing: 0,
    "shown-in-interview": 1,
    "on-cv": 2,
  };
  return required
    .map((skill) => {
      const k = skill.toLowerCase();
      const status: SkillGapStatus = textHasSkill(cvText, skill)
        ? "on-cv"
        : ev.has(k)
          ? "shown-in-interview"
          : "missing";
      const tip = status === "missing" ? tips[k] : undefined;
      return tip ? { skill, status, tip } : { skill, status };
    })
    .sort((a, b) => rank[a.status] - rank[b.status]);
}


/**
 * Pure: speaking numbers over everything the candidate said, from the
 * saved transcript TEXT only (no audio). Voice answers arrive as
 * speech-to-text, which may already drop some "um"/"uh", so fillers are a
 * lower bound. Words per minute only from browser-measured time.
 */
export function transcriptSpeech(
  turns: LiveTurn[],
  timing: SpokenTiming | null = null
): NonNullable<LiveInterviewResultJson["speech"]> {
  const answers = turns.filter((t) => t.role === "candidate" && t.content.trim());
  const m = computeSpeechMetrics(answers.map((t) => t.content).join("\n"));
  // STAR is only fair to check on story questions with a real answer.
  const stories = buildAnswerFeedback(turns).filter((f) => f.words >= 15 && /project|time|wrong|example|team|walk me/i.test(f.question));
  return {
    answerCount: answers.length,
    wordCount: m.wordCount,
    fillerCount: m.fillerCount,
    fillerPer100Words: m.fillerPer100Words,
    avgWordsPerAnswer: answers.length ? Math.round(m.wordCount / answers.length) : 0,
    hedgingCount: m.hedgingCount,
    starFull: stories.filter((f) => f.starScore === 4).length,
    starChecked: stories.length,
    wordsPerMinute: wordsPerMinute(timing),
  };
}

export interface ResultSummary {
  id: number;
  sessionId: number;
  targetRole: string;
  provider: "gemini" | "template";
  /** % of the role's skills on the CV or shown in the interview. */
  readiness: number | null;
  toLearn: number;
  topMatch: number | null;
  answerCount: number | null;
  createdAt: string;
}

/**
 * Pure: the saved JSON of a row. MariaDB (XAMPP) stores JSON as LONGTEXT,
 * so the driver can hand back a string instead of an object.
 */
export function resultJsonOf(row: LiveInterviewResult): LiveInterviewResultJson | null {
  const raw: unknown = row.result;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as LiveInterviewResultJson;
    } catch {
      return null;
    }
  }
  return (raw as LiveInterviewResultJson | null) ?? null;
}

/** Pure: the list row for one saved result (same numbers as the end screen). */
export function summarizeResult(row: LiveInterviewResult): ResultSummary {
  const r = resultJsonOf(row);
  const gap = Array.isArray(r?.skillGap) ? r.skillGap : [];
  const have = gap.filter((g) => g.status !== "missing").length;
  const matches = (Array.isArray(r?.jobs) ? r.jobs : [])
    .map((j) => j.matchPercent)
    .filter((m): m is number => typeof m === "number");
  const created = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
  return {
    id: row.id,
    sessionId: row.conversationId,
    targetRole: row.targetRole,
    provider: row.provider === "gemini" ? "gemini" : "template",
    readiness: gap.length > 0 ? Math.round((have / gap.length) * 100) : null,
    toLearn: gap.length - have,
    topMatch: matches.length > 0 ? Math.max(...matches) : null,
    answerCount: r?.speech?.answerCount ?? null,
    createdAt: created.toISOString(),
  };
}

export const RESULTS_LIST_LIMIT = 20;

/**
 * Pure: session length in seconds from two timestamps (2026-12-21
 * result redesign — "how much time did you take"). Null when either
 * end is unknown or the span makes no sense.
 */
export function durationSecondsBetween(
  start: Date | string | null | undefined,
  end: Date | string | null | undefined
): number | null {
  if (!start || !end) return null;
  const a = start instanceof Date ? start.getTime() : Date.parse(start);
  const b = end instanceof Date ? end.getTime() : Date.parse(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return Math.round((b - a) / 1000);
}

/**
 * Fix 2026-11-29 ("signal timed out"): the Gemini analysis on the end
 * screen gets at most FINISH_AI_PER_MODEL_MS per model and
 * FINISH_AI_TOTAL_MS overall, then the template answer is used. The
 * browser waits FINISH_CLIENT_TIMEOUT_MS (client/src/lib/liveInterviewApi.ts),
 * so the server always answers first.
 */
export const FINISH_AI_PER_MODEL_MS = 12_000;
export const FINISH_AI_TOTAL_MS = 20_000;

/**
 * The end-screen result (target role, jobs, skill gap, filler rate) for a
 * CV plus a transcript. `turns` may be empty: then it is from the CV alone
 * ("See what to do next" without an interview). Gemini first, bounded;
 * honest template fallback (provider stays "template").
 */
export async function buildEndResult(
  fields: CvFields | null,
  turns: LiveTurn[],
  opts: { cvOnly?: boolean; timing?: SpokenTiming | null; coachMode?: CoachMode; chosenRole?: string } = {}
): Promise<LiveInterviewResultJson> {
  // English Spoken is not an interview: no scores, no jobs, no skill
  // gap — today's mistakes, weak areas and a small improvement plan,
  // built only from his own words in the session.
  if (opts.coachMode === "teach") {
    const englishCheck = templateEnglishCheck(turns);
    const speech = transcriptSpeech(turns, opts.timing ?? null);
    const kinds = new Map<string, number>();
    for (const item of englishCheck.items) kinds.set(item.kind, (kinds.get(item.kind) ?? 0) + 1);
    const weakAreas: string[] = [];
    if (kinds.get("tense")) weakAreas.push("Verb forms and tenses — past actions need past verbs (went, built, worked).");
    if (kinds.get("word")) weakAreas.push("Word choice — some words were weak or wrong for the sentence; learn the stronger word Sara showed.");
    if (kinds.get("sentence")) weakAreas.push("Sentence building — keep sentences short: subject, verb, then the rest.");
    if ((kinds.get("filler") ?? 0) > 0 || speech.fillerPer100Words >= 4)
      weakAreas.push("Filler words (um, like, basically) — pause silently instead; it sounds more confident.");
    if (speech.answerCount > 0 && speech.wordCount / Math.max(1, speech.answerCount) < 12)
      weakAreas.push("Very short answers — add one reason or example to every answer (because..., for example...).");
    if (weakAreas.length === 0)
      weakAreas.push(
        englishCheck.checkedAnswers === 0
          ? "No English answers were checked this time — answer Sara in English next session so your mistakes can be found."
          : "No clear weak area in this session — keep speaking longer answers to stretch yourself."
      );
    const plan = [
      "Speak English out loud for 10 minutes every day — describe your day, your city and your plans.",
      "Say each corrected line from this session 5 times, then use it in your own sentence.",
      "Learn 5 new words a day and speak one sentence with each word the same day.",
      "Do one English Spoken session daily and watch the mistakes list get smaller.",
    ];
    return {
      targetRole: "",
      jobs: [],
      skillGap: [],
      provider: "template",
      disclaimer:
        "English Spoken and Communication: no interview scores. These mistakes and this plan come only from your own words in this session.",
      speech,
      answerFeedback: [],
      englishCheck,
      englishGuidance: { weakAreas, plan },
      mode: "teach",
    };
  }
  // Friend chat is not an interview: no scores, no jobs, no skill gap —
  // only "English tips from our chat", built from his own words.
  if (opts.coachMode === "friend") {
    return {
      targetRole: "",
      jobs: [],
      skillGap: [],
      provider: "template",
      disclaimer: "Friend chat: no interview scores. These tips come only from your own words in the chat.",
      speech: transcriptSpeech(turns, opts.timing ?? null),
      answerFeedback: [],
      englishCheck: templateEnglishCheck(turns),
      mode: "friend",
    };
  }
  // Real interview mode only: an English check of his own answers
  // (template rules first; Gemini's checked items replace them when it
  // answers). Practise for a specific job is coaching (2026-12-25), so
  // its result behaves like Coaching Mode: score, per-answer feedback
  // with the better line, CV gap and focus suggestion — no strict
  // English-check-only list.
  const wantsEnglishCheck = opts.coachMode === "real" && !opts.cvOnly;
  const chosenRole = cleanTargetRole(opts.chosenRole);
  let englishCheck: EnglishCheckResult | undefined = wantsEnglishCheck ? templateEnglishCheck(turns) : undefined;
  const cvSkills = fields?.skills ?? [];
  // Per-answer feedback (fix 2026-11-29): template first, Gemini wording
  // on top when its one bounded call works. Same call as the skill gap,
  // so it stays inside the 20 s finish budget.
  let answerFeedback = buildAnswerFeedback(turns);
  let jobs = jobRecommendations(fields, turns, LIVE_JOB_LIMIT);
  let tips: Record<string, string> = {};
  let provider: "gemini" | "template" = "template";
  // The role he picked before starting wins over our guess from the CV.
  let targetRole = chosenRole || inferTargetRole(fields, turns);
  let required = requiredSkillsForRole(targetRole);
  let shown = skillsMentioned(turns, required);
  if (isGeminiConfigured()) {
    try {
      const raw = await analyzeSkillGapRaw(
        buildSkillGapPrompt({
          cvMatrix: buildCvSkillsMatrix(fields),
          turns,
          answers: answerPairs(turns),
          englishCheck: wantsEnglishCheck,
        }),
        { timeoutMs: FINISH_AI_PER_MODEL_MS, totalTimeoutMs: FINISH_AI_TOTAL_MS }
      );
      const parsed = parseGeminiSkillGap(raw);
      if (parsed) {
        provider = "gemini";
        targetRole = chosenRole || parsed.targetRole;
        required = parsed.requiredSkills;
        // With no interview, nothing can have been "shown in the interview".
        shown = opts.cvOnly ? [] : parsed.shownInInterview;
        tips = parsed.tips;
        jobs = mergeJobs(groundJobs(parsed.jobs, cvSkills, turns), jobs, LIVE_JOB_LIMIT);
        answerFeedback = mergeFeedback(answerFeedback, parseGeminiFeedback(parsed.feedback, answerFeedback.length));
        if (wantsEnglishCheck) englishCheck = parseGeminiEnglishCheck(parsed.englishCheck, turns) ?? englishCheck;
      }
    } catch (err) {
      // Honest template fallback below — provider stays "template".
      console.error("[live-interview] skill-gap analysis failed:", describeTurnError(err));
    }
  }
  if (
    provider === "template" &&
    urduShare(turns) >= 0.3 &&
    !required.some((s) => s.toLowerCase() === "spoken english")
  ) {
    required = [...required, "Spoken English"];
  }
  return {
    targetRole,
    jobs,
    skillGap: classifySkills(required, cvSkills, shown, tips),
    provider,
    disclaimer: LIVE_SKILL_GAP_DISCLAIMER,
    speech: transcriptSpeech(turns, opts.timing ?? null),
    answerFeedback,
    ...(englishCheck ? { englishCheck } : {}),
    ...(opts.coachMode ? { mode: opts.coachMode } : {}),
  };
}

/** 30 CV-only analyses per hour per user (each may call Gemini once). */
export const cvInsightsLimiter = createRateLimiter(30, 60 * 60 * 1000);

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function parseId(raw: string | string[] | undefined): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function cvFieldsOf(cv: {
  userCorrectedJson?: CvFields | null;
  parsedJson?: CvFields | null;
}): CvFields | null {
  return cv.userCorrectedJson ?? cv.parsedJson ?? null;
}

export async function ownedReadyCv(cvId: number, userId: number) {
  const cv = await store.findCv(cvId);
  if (!ownsCv(cv, userId)) return null;
  return cv;
}

/**
 * Fix 2026-11-29 (QA: after /finish the same session still took answers
 * and Sara asked another question). A session with a saved result is
 * finished. If the check itself fails (e.g. migration 0017 not run yet)
 * the interview is NOT blocked — the old behaviour, logged once per call.
 */
export async function sessionFinished(id: number): Promise<boolean> {
  try {
    return await store.isSessionFinished(id);
  } catch (err) {
    console.error("[live-interview] finished-check failed:", describeTurnError(err));
    return false;
  }
}

export const INTERVIEW_FINISHED_MESSAGE =
  "This interview is finished. Your results are saved — start a new interview to practise again.";

export async function ownedSession(id: number, userId: number) {
  const s = await store.findSession(id);
  if (!s || s.userId !== userId || !s.title.startsWith(LIVE_TITLE_PREFIX)) {
    return null;
  }
  return s;
}

/** Fixed-length, key-free description of a turn failure for the server log. */
export function describeTurnError(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  const raw = err instanceof Error ? err.message : String(err);
  const key = process.env.GEMINI_API_KEY;
  let msg = key && key.length >= 8 ? raw.split(key).join("[redacted]") : raw;
  msg = msg.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]");
  if (msg.length > 240) msg = `${msg.slice(0, 240)}…`;
  return `${name}: ${msg}`;
}

/**
 * The message the candidate sees when a turn fails. AIError messages are
 * fixed strings written in this codebase (never upstream text — Task 05
 * L-6), so they are safe to show and tell him WHY (bad key, wrong model,
 * timeout). Anything else is a server bug: point him at the terminal.
 */
export function turnErrorMessage(err: unknown): string {
  if (err instanceof AIQuotaExceededError) {
    return "The free Gemini quota is used up for now. Please try again in a few minutes.";
  }
  if (err instanceof AIConfigError) {
    return `The interviewer could not reply: ${err.message}`;
  }
  if (err instanceof AIError) {
    return `The interviewer could not reply: ${err.message} Say your answer again in a moment.`;
  }
  return "The interviewer could not reply (server error — see the terminal). Say your answer again in a moment.";
}

/** Pure: the replacement line for a Hindi-script reply, in his language. */
export function scriptFallbackFor(turns: LiveTurn[], language: "en" | "ur" | "roman-ur"): string {
  const last = [...turns].reverse().find((t) => t.role === "candidate")?.content ?? "";
  const spoken = detectTurnLanguage(last);
  return SCRIPT_FALLBACK[spoken !== "en" ? spoken : language];
}

function sse(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

router.use(requireAuth);

router.get("/status", (_req, res) => {
  const gemini = isGeminiConfigured();
  res.json({
    provider: gemini ? "gemini" : "template",
    model: gemini ? resolveAiConfig().model : null,
    // The live voice call needs Gemini; without it the page uses the
    // text path (template interviewer) straight away.
    live: gemini,
  });
});

router.post(
  "/sessions",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const cvId = (req.body as { cvId?: unknown } | undefined)?.cvId;
    if (typeof cvId !== "number" || !Number.isInteger(cvId) || cvId <= 0) {
      res.status(400).json({ error: "cvId must be a positive integer." });
      return;
    }
    const cv = await ownedReadyCv(cvId, userId);
    if (!cv) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    if (cv.status !== "ready") {
      res.status(409).json({
        error: "This CV could not be read. Try uploading it again, or upload the DOCX version.",
        code: "CV_NOT_READY",
      });
      return;
    }
    const name = candidateFirstName(cvFieldsOf(cv));
    // Coach mode / real interview from the start screen (default coach).
    const body = req.body as {
      coachMode?: unknown;
      targetRole?: unknown;
      inputMode?: unknown;
      jobDescription?: unknown;
      practiceFocus?: unknown;
      // Coaching / Real Interview setup form (2026-12-21). setupFlow
      // marks a start that came through the form + confirmation card,
      // so the required fields are enforced server-side too. Starts
      // from the old Live Interview screen send no setupFlow and keep
      // working exactly as before.
      setupFlow?: unknown;
      targetJob?: unknown;
      positionLevel?: unknown;
      sessionLanguage?: unknown;
      sessionSkills?: unknown;
      currentJobTitle?: unknown;
      company?: unknown;
    };
    const coachMode = parseCoachMode(body.coachMode);
    // Job role he picked (optional) — kept in the title, like the mode.
    const targetRole = cleanTargetRole(body.targetRole);
    const inputMode =
      body.inputMode === "voice" || body.inputMode === "text" || body.inputMode === "both"
        ? body.inputMode
        : null;
    // Practice page: a pasted job ad and/or a chosen focus, saved with the
    // session so Sara's questions are tailored to them (migration 0021).
    const jobDescription = cleanJobDescription(body.jobDescription) || null;
    const practiceFocus = cleanPracticeFocus(body.practiceFocus) || null;
    const setupFlow =
      body.setupFlow === true &&
      (coachMode === "coach" || coachMode === "job" || coachMode === "real" || coachMode === "teach");
    const targetJob = cleanSetupLine(body.targetJob) || targetRole;
    // English Spoken reuses the 0024 columns: level -> positionLevel,
    // topic -> targetJob. No new migration.
    const englishLevel = coachMode === "teach" ? parseEnglishLevel(body.positionLevel) : null;
    const englishTopic = coachMode === "teach" ? parseEnglishTopic(body.targetJob) : null;
    const positionLevel = parsePositionLevel(body.positionLevel);
    const sessionLanguage = parseSessionLanguage(body.sessionLanguage);
    const sessionSkills = cleanSessionSkills(body.sessionSkills);
    const currentJobTitle = cleanSetupLine(body.currentJobTitle);
    const company = cleanSetupLine(body.company);
    if (setupFlow) {
      const missing: string[] = [];
      if (coachMode === "teach") {
        if (!englishLevel) missing.push("English level");
        if (!englishTopic) missing.push("talk topic");
      } else {
        if (!targetJob) missing.push(coachMode === "real" || coachMode === "job" ? "job title" : "target job");
        if (!positionLevel) missing.push("position/level");
        if (!sessionLanguage) missing.push("language");
      }
      if (coachMode === "job") {
        // Specific-job coaching: the pasted job description is required
        // (Sara coaches from it + the CV); current title and extra
        // skills are optional additions to the profile information.
        if (!jobDescription) missing.push("job description");
      }
      if (coachMode === "real") {
        if (!currentJobTitle) missing.push("current job title");
        if (!jobDescription) missing.push("job description");
        if (sessionSkills.length === 0) missing.push("required skills");
      }
      if (missing.length > 0) {
        res.status(400).json({
          error: `Please complete the setup form first — missing: ${missing.join(", ")}.`,
          code: "SETUP_INCOMPLETE",
        });
        return;
      }
    }
    const sessionId = await store.createSession(
      userId,
      sessionTitle(name, coachMode, targetRole || targetJob),
      inputMode,
      {
        jobDescription,
        practiceFocus,
        sessionMode: setupFlow ? coachMode : null,
        targetJob: setupFlow ? (coachMode === "teach" ? englishTopic : targetJob) : null,
        positionLevel: setupFlow
          ? coachMode === "teach"
            ? englishLevel
            : positionLevel
          : null,
        sessionLanguage: setupFlow
          ? coachMode === "teach"
            ? "english"
            : sessionLanguage
          : null,
        sessionSkills: setupFlow && sessionSkills.length > 0 ? sessionSkills : null,
        currentJobTitle: setupFlow && currentJobTitle ? currentJobTitle : null,
        company: setupFlow && company ? company : null,
        cvId,
      }
    );
    res.status(201).json({
      sessionId,
      candidateName: name,
      coachMode,
      targetRole,
      practiceFocus,
      positionLevel: setupFlow
        ? coachMode === "teach"
          ? englishLevel
          : positionLevel
        : null,
      sessionLanguage: setupFlow
        ? coachMode === "teach"
          ? "english"
          : sessionLanguage
        : null,
    });
  })
);

/**
 * GET /sessions/:id → resume after a page refresh (fix 2026-11-29, QA P1:
 * F5 lost the interview). Owner-only, 404 otherwise. Returns the saved
 * turns so the page can show the chat again and carry on in the SAME
 * session (no new, orphan session). finished=true once a result is saved.
 */
router.get(
  "/sessions/:id",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseId(req.params.id);
    if (!userId || !id) {
      res.status(userId ? 404 : 401).json({ error: userId ? "Session not found." : "Unauthorized" });
      return;
    }
    const session = await ownedSession(id, userId);
    if (!session) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    const rows = await store.listTurns(id);
    res.json({
      sessionId: id,
      turns: toLiveTurns(rows),
      coachMode: coachModeFromTitle(session.title),
      targetRole: targetRoleFromTitle(session.title),
      finished: await sessionFinished(id),
      // The turn limit is reached: only "see results" is left.
      full: rows.length >= LIVE_MAX_TURNS,
    });
  })
);

router.post(
  "/sessions/:id/turn",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseId(req.params.id);
    if (!userId || !id) {
      res.status(userId ? 404 : 401).json({ error: userId ? "Session not found." : "Unauthorized" });
      return;
    }
    const checked = validateTurnInput(req.body);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return;
    }
    const input = checked.value;
    const session = await ownedSession(id, userId);
    if (!session) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    if (await sessionFinished(id)) {
      res.status(409).json({ error: INTERVIEW_FINISHED_MESSAGE, code: "INTERVIEW_FINISHED" });
      return;
    }
    const cv = await ownedReadyCv(input.cvId, userId);
    if (!cv) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    const rows = await store.listTurns(id);
    if (rows.length === 0 && input.content) {
      res.status(400).json({ error: "The interviewer speaks first." });
      return;
    }
    if (rows.length > 0 && !input.content) {
      res.status(400).json({ error: "Answer content is required." });
      return;
    }
    if (rows.length >= LIVE_MAX_TURNS) {
      res.status(409).json({ error: "This interview has ended.", code: "INTERVIEW_ENDED" });
      return;
    }
    const rateKey = `live:${userId}`;
    if (liveInterviewLimiter.isLimited(rateKey)) {
      res.set("Retry-After", String(liveInterviewLimiter.retryAfterSeconds(rateKey)));
      res.status(429).json({ error: "Too many interview turns. Please wait a little." });
      return;
    }
    liveInterviewLimiter.record(rateKey);

    const turns: LiveTurn[] = toLiveTurns(rows);
    let userTurnId: number | null = null;
    if (input.content) {
      // Urdu fix: his words typed / dictated in Hindi letters → Urdu
      // letters, before saving and before Sara reads them.
      const answer = devanagariToUrdu(input.content);
      userTurnId = await store.insertTurn(id, "user", answer);
      turns.push({ role: "candidate", content: answer });
    }
    const fields = cvFieldsOf(cv);
    const name = candidateFirstName(fields);
    const phase = interviewPhase(turns);
    const language = replyLanguage(turns);
    const gemini = isGeminiConfigured();

    // Fix 2026-11-22 (the real "could not reply" bug): this used to listen
    // to req "close". On Node 16+ the REQUEST emits "close" as soon as its
    // body has been read — not when the browser leaves — so every turn was
    // marked aborted at once: the Gemini stream was dropped, the error was
    // never sent and nothing was logged. The RESPONSE "close" event fires
    // only when the reply finished or the browser really disconnected.
    let aborted = false;
    res.on?.("close", () => {
      if (!res.writableFinished) aborted = true;
    });

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    sse(res, "meta", { provider: gemini ? "gemini" : "template" });

    let replyText = "";
    let ended = false;
    let badScript = false;
    let rawReply = ""; // everything the model sent, for the Urdu-letter fix
    try {
      if (gemini) {
        const filter = createEndMarkerFilter();
        const system = buildTextSystemInstruction({
          candidateName: name,
          cvMatrix: buildCvSkillsMatrix(fields),
          topics: buildInterviewTopics(fields),
          coachMode: coachModeFromTitle(session.title),
          targetRole: targetRoleFromTitle(session.title),
          jobDescription: session.jobDescription,
          practiceFocus: session.practiceFocus,
          candidateGoal: await store.loadCandidateGoal(userId),
          setup: setupOfSession(session),
          turns,
          phase,
          language,
          urduVoice: input.urduVoice,
        });
        await streamInterviewerReply(
          buildChatContents(turns),
          system,
          (chunk) => {
            const out = filter.push(chunk);
            if (!out || aborted || badScript) return;
            // Hindi-script guard (fix 2026-11-29): stop showing the reply
            // the moment Devanagari appears; it is replaced below.
            rawReply += out;
            if (hasDevanagari(out)) {
              badScript = true;
              return;
            }
            replyText += out;
            sse(res, "delta", { text: out });
          },
          { isAborted: () => aborted }
        );
        const tail = filter.flush();
        if (tail) rawReply += tail;
        if (tail && hasDevanagari(tail)) badScript = true;
        if (tail && !aborted && !badScript) {
          replyText += tail;
          sse(res, "delta", { text: tail });
        }
        if (badScript && !aborted) {
          // Turn the Hindi letters into Urdu letters (same words); only
          // if nothing readable is left, use the fixed fallback line.
          console.error("[live-interview] reply used Hindi (Devanagari) script — converted to Urdu script");
          const converted = devanagariToUrdu(rawReply).trim();
          replyText = converted || scriptFallbackFor(turns, language);
          sse(res, "replace", { text: replyText });
        }
        ended = filter.ended || phase === "closing";
      } else {
        const t = templateInterviewerReply({
          candidateName: name,
          plan: buildQuestionPlan(fields),
          localPlan: buildLocalQuestionPlan(fields),
          turns,
          phase,
          mode: coachModeFromTitle(session.title),
          tip: quickEnglishTip(turns),
        });
        ended = t.ended;
        // Send in word groups so the UI behaves the same as streaming.
        const parts = t.text.match(/\S+\s*/g) ?? [t.text];
        for (let i = 0; i < parts.length; i += 4) {
          const chunk = parts.slice(i, i + 4).join("");
          replyText += chunk;
          sse(res, "delta", { text: chunk });
        }
      }
      if (aborted) throw new Error("client closed");
      const clean = stripEndMarker(replyText).text;
      if (!clean) throw new AIError("The interviewer returned an empty reply.");
      await store.insertTurn(id, "assistant", clean);
      sse(res, "done", {
        ended,
        language,
        questionNumber: countInterviewerTurns(turns) + 1,
      });
    } catch (err) {
      // Roll back the candidate turn so a retry is clean (no orphan).
      if (userTurnId !== null) {
        try {
          await store.deleteTurn(userTurnId);
        } catch {
          /* best effort */
        }
      }
      // Fix 2026-11-29 (QA): when the OPENING turn fails, the session has
      // no turns at all — delete it so no empty "Live interview" row is
      // left behind. The page then goes back to the start screen.
      let sessionClosed = false;
      if (rows.length === 0) {
        try {
          sessionClosed = await store.deleteEmptySession(id);
        } catch {
          /* best effort */
        }
      }
      if (!aborted) {
        // Fix 2026-11-21: the real cause used to be swallowed here, so
        // the laptop terminal showed nothing when every reply failed.
        console.error("[live-interview] reply failed:", describeTurnError(err));
        const code =
          err instanceof AIQuotaExceededError
            ? "AI_QUOTA"
            : err instanceof AIConfigError
              ? "AI_CONFIG"
              : "AI_ERROR";
        sse(res, "error", { error: turnErrorMessage(err), code, sessionClosed });
      }
    }
    res.end();
  })
);

router.post(
  "/sessions/:id/finish",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseId(req.params.id);
    if (!userId || !id) {
      res.status(userId ? 404 : 401).json({ error: userId ? "Session not found." : "Unauthorized" });
      return;
    }
    const cvId = (req.body as { cvId?: unknown } | undefined)?.cvId;
    if (typeof cvId !== "number" || !Number.isInteger(cvId) || cvId <= 0) {
      res.status(400).json({ error: "cvId must be a positive integer." });
      return;
    }
    const session = await ownedSession(id, userId);
    if (!session) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    const cv = await ownedReadyCv(cvId, userId);
    if (!cv) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    const fields = cvFieldsOf(cv);
    const turns = toLiveTurns(await store.listTurns(id));
    const timing = parseSpokenTiming((req.body as { timing?: unknown } | undefined)?.timing);
    const result = await buildEndResult(fields, turns, {
      timing,
      coachMode: coachModeFromTitle(session.title),
      chosenRole: targetRoleFromTitle(session.title),
    });
    // Result redesign (2026-12-21): how long the session took, saved
    // inside the result JSON (no new column/migration).
    result.durationSeconds = durationSecondsBetween(session.createdAt, new Date());
    // Fix P0-2 (2026-11-29): save it, so the end screen is not lost.
    // A save failure (e.g. migration 0017 not run yet) must not hide the
    // result from the candidate: log it and report saved=false.
    let resultId: number | null = null;
    try {
      resultId = await store.saveResult({ userId, conversationId: id, cvId, result });
    } catch (err) {
      console.error("[live-interview] could not save the result:", describeTurnError(err));
    }
    res.json({ ...result, source: "interview", resultId, saved: resultId !== null && resultId > 0 });
  })
);

/**
 * POST /cv-insights { cvId } → the same end screen from the CV ALONE
 * (landing step 3 "See what to do next", no interview). Owner-only, the CV
 * must be ready. Not saved: there is no interview session to attach it to.
 */
router.post(
  "/cv-insights",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const cvId = (req.body as { cvId?: unknown } | undefined)?.cvId;
    if (typeof cvId !== "number" || !Number.isInteger(cvId) || cvId <= 0) {
      res.status(400).json({ error: "cvId must be a positive integer." });
      return;
    }
    const cv = await ownedReadyCv(cvId, userId);
    if (!cv) {
      res.status(404).json({ error: "CV not found." });
      return;
    }
    if (cv.status !== "ready") {
      res.status(409).json({
        error: "This CV could not be read. Try uploading it again, or upload the DOCX version.",
        code: "CV_NOT_READY",
      });
      return;
    }
    const rateKey = `cv-insights:${userId}`;
    if (cvInsightsLimiter.isLimited(rateKey)) {
      res.set("Retry-After", String(cvInsightsLimiter.retryAfterSeconds(rateKey)));
      res.status(429).json({ error: "Too many requests. Please wait a little." });
      return;
    }
    cvInsightsLimiter.record(rateKey);
    const result = await buildEndResult(cvFieldsOf(cv), [], { cvOnly: true });
    res.json({ ...result, source: "cv", resultId: null, saved: false });
  })
);

router.get(
  "/results",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rows = await store.listResults(userId, RESULTS_LIST_LIMIT);
    res.json({ results: rows.map(summarizeResult) });
  })
);

router.get(
  "/results/:id",
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    const id = parseId(req.params.id);
    if (!userId || !id) {
      res.status(userId ? 404 : 401).json({ error: userId ? "Result not found." : "Unauthorized" });
      return;
    }
    const row = await store.findResult(id, userId);
    if (!row) {
      res.status(404).json({ error: "Result not found." });
      return;
    }
    const saved = resultJsonOf(row);
    if (!saved) {
      res.status(404).json({ error: "Result not found." });
      return;
    }
    // Older saved results have no durationSeconds: derive it from the
    // session start and the result save time (both real records).
    let durationSeconds = saved.durationSeconds ?? null;
    if (durationSeconds === null) {
      const session = await store.findSession(row.conversationId).catch(() => null);
      durationSeconds = durationSecondsBetween(session?.createdAt, row.createdAt);
    }
    res.json({
      result: { ...saved, durationSeconds, resultId: row.id, saved: true },
      cvId: row.cvId ?? null,
      summary: summarizeResult(row),
    });
  })
);

export default router;
