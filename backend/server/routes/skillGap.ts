/**
 * Skill gap analysis API (mounted at /api/v1/skill-gap, all endpoints require auth).
 *
 * No new tables — reads the user's confirmed CV skills, completed-interview
 * job profiles ("practiced" skills), and compares them against a target role's
 * required skills.
 *
 * - GET  /inputs   → { cvSkills, practicedSkills, jobProfiles }
 * - POST /analyze  → { targetRole, requiredSkills[] } (or { jobProfileId })
 *                    → { demonstrated[], needsEvidence[], missing[],
 *                        practiceQuestions, weeklyPlan, planProvider,
 *                        disclaimer }
 *
 * HONESTY:
 * - "demonstrated" = the skill is on your confirmed CV.
 * - "needs evidence" = practiced in a completed interview but not on your CV.
 * - "missing" = neither. A skill being absent from your CV does NOT mean you
 *   lack it — the disclaimer says so explicitly.
 * - The weekly plan uses Gemini's generateSkillPlan when a real provider is
 *   configured; otherwise a clearly-labeled template plan. Practice
 *   questions are always template-generated and labeled as such.
 *
 * POST /analyze is rate-limited (20/hr per user) because it may make one
 * LLM call. See server/lib/rateLimit.ts.
 */
import { Router } from "express";
import type { Request } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  cvs,
  interviewSessions,
  jobProfiles,
  skillGapAnalyses,
  type JobProfile,
  type SkillGapAnalysisResults,
} from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { aiAssistLimiter } from "../lib/rateLimit.js";
import { getQuestionProvider } from "../ai/index.js";
import { AIError, AINotSupportedError } from "../ai/errors.js";
import type {
  GenerateSkillPlanResult,
  SkillPlanWeek,
} from "../ai/types.js";

const router = Router();

export const SKILL_GAP_MAX_SKILLS = 50;
export const SKILL_GAP_SKILL_MAX_LENGTH = 80;
export const SKILL_GAP_DEFAULT_WEEKS = 4;
/** Max CVs a single analysis may draw its skill union from. */
export const SKILL_GAP_MAX_CVS = 20;
/** Max stored analyses returned by GET /analyses. */
export const SKILL_GAP_HISTORY_LIMIT = 20;

export const SKILL_GAP_DISCLAIMER =
  "A skill listed as missing is only absent from your CV and interview history — it does not mean you lack the skill. Add it to your CV if you have it, or practice it below if you don't.";

// ---------------------------------------------------------------------------
// Pure helpers (exported for unit tests)
// ---------------------------------------------------------------------------

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

export function parseIdParam(raw: string | string[]): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const id = Number(s);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Lowercase-trim-dedupe, preserving first-seen display form. */
export function normalizeSkills(raw: unknown[]): string[] {
  const seen = new Map<string, string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key) && trimmed.length <= SKILL_GAP_SKILL_MAX_LENGTH) {
      seen.set(key, trimmed);
    }
    if (seen.size >= SKILL_GAP_MAX_SKILLS) break;
  }
  return [...seen.values()];
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function validateAnalyzeInput(
  body: unknown
): ValidationResult<{
  targetRole: string;
  requiredSkills: string[];
  jobProfileId?: number;
  cvIds?: number[];
}> {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid input." };
  }
  const b = body as {
    targetRole?: unknown;
    requiredSkills?: unknown;
    jobProfileId?: unknown;
    cvIds?: unknown;
  };
  let jobProfileId: number | undefined;
  if (b.jobProfileId !== undefined) {
    const id = Number(b.jobProfileId);
    if (!Number.isInteger(id) || id <= 0) {
      return { ok: false, error: "jobProfileId must be a positive integer." };
    }
    jobProfileId = id;
  }
  // Task 05 (M-B22): optional cvIds — WHICH CVs feed the skill union.
  // Default (absent) = all of the user's CVs, as before.
  let cvIds: number[] | undefined;
  if (b.cvIds !== undefined) {
    const parsed = parseCvIds(b.cvIds);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    cvIds = parsed.value;
  }
  const targetRole =
    typeof b.targetRole === "string" ? b.targetRole.trim() : "";
  const requiredSkills = normalizeSkills(
    Array.isArray(b.requiredSkills) ? b.requiredSkills : []
  );
  if (!targetRole && jobProfileId === undefined) {
    return {
      ok: false,
      error: "Provide a target role or a job profile.",
    };
  }
  if (targetRole.length > 200) {
    return { ok: false, error: "Target role is too long." };
  }
  if (requiredSkills.length === 0 && jobProfileId === undefined) {
    return {
      ok: false,
      error: "Provide at least one required skill, or pick a job profile.",
    };
  }
  return { ok: true, value: { targetRole, requiredSkills, jobProfileId, cvIds } };
}

/**
 * Task 05 (M-B22): validate + dedupe a client-supplied cvIds list.
 * Accepts numbers or numeric strings; rejects non-integers, ids <= 0,
 * and lists longer than SKILL_GAP_MAX_CVS. An empty array is valid and
 * means "no CVs" (empty skill union) — distinct from absent ("all CVs").
 */
export function parseCvIds(raw: unknown): ValidationResult<number[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "cvIds must be an array of CV ids." };
  }
  if (raw.length > SKILL_GAP_MAX_CVS) {
    return {
      ok: false,
      error: `Pick at most ${SKILL_GAP_MAX_CVS} CVs per analysis.`,
    };
  }
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const id = typeof item === "number" ? item : Number(item);
    if (!Number.isInteger(id) || id <= 0) {
      return { ok: false, error: "cvIds must contain positive integers." };
    }
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return { ok: true, value: ids };
}

export interface SkillGapResult {
  skill: string;
  status: "demonstrated" | "needs-evidence" | "missing";
}

/** Priority order: missing first, then needs-evidence, then demonstrated. */
export function compareSkills(
  required: string[],
  cvSkills: string[],
  practicedSkills: string[]
): SkillGapResult[] {
  const cv = new Set(cvSkills.map((s) => s.toLowerCase()));
  const practiced = new Set(practicedSkills.map((s) => s.toLowerCase()));
  const rank: Record<SkillGapResult["status"], number> = {
    missing: 0,
    "needs-evidence": 1,
    demonstrated: 2,
  };
  return required
    .map((skill) => {
      const key = skill.toLowerCase();
      const status: SkillGapResult["status"] = cv.has(key)
        ? "demonstrated"
        : practiced.has(key)
          ? "needs-evidence"
          : "missing";
      return { skill, status };
    })
    .sort((a, b) => rank[a.status] - rank[b.status]);
}

/** Template practice questions per gap skill — always labeled as templates. */
export function practiceQuestionsFor(skill: string): string[] {
  return [
    `Explain ${skill} in your own words, as if teaching a beginner.`,
    `Describe a project or task where you used ${skill}. What was the outcome?`,
    `What is a common mistake people make with ${skill}, and how do you avoid it?`,
  ];
}

/** Template weekly plan — used when no real AI provider is configured. */
export function templateWeeklyPlan(
  gaps: string[],
  weeks: number = SKILL_GAP_DEFAULT_WEEKS
): SkillPlanWeek[] {
  const plan: SkillPlanWeek[] = [];
  if (gaps.length === 0) {
    return [
      {
        week: 1,
        focus: "Keep your edge",
        actions: [
          "Do one mock interview this week to keep demonstrated skills sharp.",
          "Add any new skills you pick up to your CV.",
        ],
      },
    ];
  }
  const perWeek = Math.max(1, Math.ceil(gaps.length / weeks));
  for (let w = 0; w < weeks; w++) {
    const chunk = gaps.slice(w * perWeek, (w + 1) * perWeek);
    if (chunk.length === 0) break;
    plan.push({
      week: w + 1,
      focus: chunk.join(", "),
      actions: chunk.flatMap((skill) => [
        `Study the fundamentals of ${skill} (docs + one tutorial).`,
        `Build a tiny practice exercise using ${skill}.`,
      ]),
    });
  }
  return plan;
}

export function ownsJobProfile(
  profile: JobProfile | null | undefined,
  userId: number
): profile is JobProfile {
  return !!profile && profile.userId === userId;
}

/**
 * Task 05 (M-B22): the exact results object stored per analysis and
 * returned by POST /analyze and GET /analyses. Pure, so tests can
 * round-trip it through JSON without a database.
 */
export function buildAnalysisResults(input: {
  targetRole: string;
  comparison: SkillGapResult[];
  practiceQuestions: Record<string, string[]>;
  weeklyPlan: SkillPlanWeek[];
  planProvider: "gemini" | "template";
}): SkillGapAnalysisResults {
  return {
    targetRole: input.targetRole,
    comparison: input.comparison,
    practiceQuestions: input.practiceQuestions,
    practiceQuestionsNote:
      "Practice questions are template-generated starting points, not AI-personalized.",
    weeklyPlan: input.weeklyPlan,
    planProvider: input.planProvider,
    disclaimer: SKILL_GAP_DISCLAIMER,
  };
}

/** Public shape of one stored analysis (GET /analyses). */
export function toPublicAnalysis(row: {
  id: number;
  jobProfileId: number | null;
  cvIds: number[] | null;
  results: SkillGapAnalysisResults | null;
  createdAt: Date | string;
}): {
  id: number;
  jobProfileId: number | null;
  cvIds: number[] | null;
  results: SkillGapAnalysisResults | null;
  createdAt: string;
} {
  return {
    id: row.id,
    jobProfileId: row.jobProfileId,
    cvIds: row.cvIds,
    results: row.results,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Internal data access
// ---------------------------------------------------------------------------

/**
 * Union of confirmed CV skills (user corrections win over parser output).
 * Task 05 (M-B22): when `cvIds` is given, ONLY those CVs feed the union
 * — and only when they belong to this user (the query filters by userId,
 * so another user's CV id simply matches nothing). The caller checks
 * `foundIds` to tell "you picked a CV that isn't yours" apart from
 * "that CV has no skills". Absent cvIds = all of the user's CVs, as
 * before. Stale/failed-parse CVs contribute nothing (no parsed fields),
 * which is why the picker (GET /inputs) also returns each CV's status.
 */
async function loadCvSkills(
  userId: number,
  cvIds?: number[]
): Promise<{ skills: string[]; foundIds: number[] }> {
  // Empty cvIds = "no CVs" (empty union) — skip the query entirely,
  // because `IN ()` is not valid SQL.
  if (cvIds !== undefined && cvIds.length === 0) {
    return { skills: [], foundIds: [] };
  }
  const where =
    cvIds === undefined
      ? eq(cvs.userId, userId)
      : and(eq(cvs.userId, userId), inArray(cvs.id, cvIds));
  const rows = await db
    .select({
      id: cvs.id,
      corrected: cvs.userCorrectedJson,
      parsed: cvs.parsedJson,
    })
    .from(cvs)
    .where(where);
  const all: string[] = [];
  for (const row of rows) {
    const fields = row.corrected ?? row.parsed;
    if (fields && Array.isArray(fields.skills)) all.push(...fields.skills);
  }
  return { skills: normalizeSkills(all), foundIds: rows.map((r) => r.id) };
}

/** CV picker data for GET /inputs (id + filename + status). */
async function loadCvSummaries(userId: number) {
  const rows = await db
    .select({
      id: cvs.id,
      originalFilename: cvs.originalFilename,
      status: cvs.status,
    })
    .from(cvs)
    .where(eq(cvs.userId, userId));
  return rows;
}

/**
 * Skills from job profiles tied to COMPLETED interview sessions —
 * "practiced", not proven.
 */
async function loadPracticedSkills(userId: number): Promise<string[]> {
  const sessions = await db
    .select({ jobProfileId: interviewSessions.jobProfileId })
    .from(interviewSessions)
    .where(
      and(
        eq(interviewSessions.userId, userId),
        eq(interviewSessions.status, "completed")
      )
    );
  const profileIds = [
    ...new Set(
      sessions
        .map((s) => s.jobProfileId)
        .filter((id): id is number => typeof id === "number")
    ),
  ];
  const all: string[] = [];
  for (const id of profileIds) {
    const rows = await db
      .select({ requiredSkills: jobProfiles.requiredSkills })
      .from(jobProfiles)
      .where(eq(jobProfiles.id, id))
      .limit(1);
    const skills = rows[0]?.requiredSkills;
    if (Array.isArray(skills)) all.push(...skills);
  }
  return normalizeSkills(all);
}

async function loadJobProfileSummaries(userId: number) {
  const rows = await db
    .select({
      id: jobProfiles.id,
      title: jobProfiles.title,
      requiredSkills: jobProfiles.requiredSkills,
    })
    .from(jobProfiles)
    .where(eq(jobProfiles.userId, userId));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    requiredSkills: Array.isArray(r.requiredSkills) ? r.requiredSkills : [],
  }));
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

router.get(
  "/inputs",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const [cvSkills, practicedSkills, profiles, cvList] = await Promise.all([
      loadCvSkills(userId),
      loadPracticedSkills(userId),
      loadJobProfileSummaries(userId),
      loadCvSummaries(userId),
    ]);
    // Task 05 (M-B22): the picker needs the CV list (id/filename/status)
    // so the user can choose which CVs feed the skill union.
    res.json({
      cvSkills: cvSkills.skills,
      practicedSkills,
      jobProfiles: profiles,
      cvs: cvList,
    });
  })
);

/**
 * Task 05 (M-B22): history of saved analyses, newest first.
 * GET /analyses → { analyses: [{ id, jobProfileId, cvIds, results, createdAt }] }
 */
router.get(
  "/analyses",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rows = await db
      .select()
      .from(skillGapAnalyses)
      .where(eq(skillGapAnalyses.userId, userId))
      .orderBy(desc(skillGapAnalyses.createdAt), desc(skillGapAnalyses.id))
      .limit(SKILL_GAP_HISTORY_LIMIT);
    res.json({ analyses: rows.map((r) => toPublicAnalysis(r)) });
  })
);

router.post(
  "/analyze",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rateKey = `skill-gap:${userId}`;
    if (aiAssistLimiter.isLimited(rateKey)) {
      res.set(
        "Retry-After",
        String(aiAssistLimiter.retryAfterSeconds(rateKey))
      );
      res.status(429).json({
        error:
          "Too many analyses. Please wait a while before trying again.",
      });
      return;
    }
    const checked = validateAnalyzeInput(req.body);
    if (!checked.ok || !checked.value) {
      res.status(400).json({ error: checked.error ?? "Invalid input." });
      return;
    }

    let { targetRole, requiredSkills } = checked.value;
    if (checked.value.jobProfileId !== undefined) {
      const rows = await db
        .select()
        .from(jobProfiles)
        .where(eq(jobProfiles.id, checked.value.jobProfileId))
        .limit(1);
      const profile = rows[0] ?? null;
      if (!ownsJobProfile(profile, userId)) {
        res.status(404).json({ error: "Job profile not found." });
        return;
      }
      if (!targetRole) targetRole = profile.title;
      if (requiredSkills.length === 0 && Array.isArray(profile.requiredSkills)) {
        requiredSkills = normalizeSkills(profile.requiredSkills);
      }
      if (requiredSkills.length === 0) {
        res.status(400).json({
          error: "This job profile has no required skills to compare.",
        });
        return;
      }
    }
    aiAssistLimiter.record(rateKey);

    // Task 05 (M-B22): the skill union comes from the requested CVs
    // only (default: all of the user's CVs). A requested id that is not
    // one of this user's CVs is a 404, not a silent skip — otherwise a
    // typo'd id would quietly analyse the wrong skill set.
    const { skills: cvSkills, foundIds } = await loadCvSkills(
      userId,
      checked.value.cvIds
    );
    if (
      checked.value.cvIds !== undefined &&
      foundIds.length !== checked.value.cvIds.length
    ) {
      res.status(404).json({ error: "One of the selected CVs was not found." });
      return;
    }
    const [practicedSkills] = await Promise.all([
      loadPracticedSkills(userId),
    ]);
    const comparison = compareSkills(requiredSkills, cvSkills, practicedSkills);
    const gaps = comparison
      .filter((c) => c.status !== "demonstrated")
      .map((c) => c.skill);

    const practiceQuestions: Record<string, string[]> = {};
    for (const skill of gaps) {
      practiceQuestions[skill] = practiceQuestionsFor(skill);
    }

    // Weekly plan: real AI when configured, else an honest template plan.
    let weeklyPlan: SkillPlanWeek[];
    let planProvider: "gemini" | "template" = "template";
    const provider = getQuestionProvider();
    if (typeof provider.generateSkillPlan === "function") {
      try {
        const plan: GenerateSkillPlanResult = await provider.generateSkillPlan({
          targetRole,
          currentSkills: [...cvSkills, ...practicedSkills],
          weeks: SKILL_GAP_DEFAULT_WEEKS,
        });
        weeklyPlan = plan.weeklyPlan;
        planProvider = "gemini";
      } catch (err) {
        if (err instanceof AIError && !(err instanceof AINotSupportedError)) {
          // Real provider failed (quota/network) — template plan still helps.
        } else if (!(err instanceof AINotSupportedError)) {
          throw err;
        }
        weeklyPlan = templateWeeklyPlan(gaps);
      }
    } else {
      weeklyPlan = templateWeeklyPlan(gaps);
    }

    const results = buildAnalysisResults({
      targetRole,
      comparison,
      practiceQuestions,
      weeklyPlan,
      planProvider,
    });

    // Task 05 (M-B22): persist the analysis (migration 0014). The
    // insert is best-effort: a DB failure must not destroy a computed
    // analysis, but the response says so honestly via `saved`.
    let savedId: number | null = null;
    try {
      const [inserted] = await db
        .insert(skillGapAnalyses)
        .values({
          userId,
          jobProfileId: checked.value.jobProfileId ?? null,
          cvIds:
            checked.value.cvIds === undefined
              ? null
              : [...checked.value.cvIds],
          results,
        })
        .$returningId();
      savedId = inserted?.id ?? null;
    } catch {
      savedId = null;
    }

    res.json({
      ...results,
      // Task 05 (M-B22): the analysis is persisted (migration 0014) so
      // it survives a refresh; GET /analyses lists it. `saved: false`
      // (with the analysis still returned) means the insert failed and
      // this result is not in history — never silently pretend it was.
      analysisId: savedId,
      saved: savedId !== null,
    });
  })
);

export default router;
