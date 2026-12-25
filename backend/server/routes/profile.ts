/**
 * Profile dashboard API (mounted at /api/v1/profile, auth required).
 *
 * - GET   /            → everything the /profile page shows, aggregated
 *                        from the user's REAL rows: account + saved profile
 *                        details, live-interview sessions/results, legacy
 *                        text-interview sessions, uploaded CVs, CV Builder
 *                        documents and saved practice jobs. No sample data:
 *                        empty histories come back as empty lists / nulls.
 * - PUT   /            → save profile details (name parts on `users`, the
 *                        optional fields on `user_profiles`, migration 0020).
 * - PATCH /default-cv  → mark one of the user's uploaded CVs as default
 *                        (or clear it with { cvId: null }).
 *
 * Saved practice jobs themselves are CRUD through the existing
 * /api/v1/job-profiles API; this endpoint only reads them for display.
 */
import { Router } from "express";
import type { Request } from "express";
import { and, desc, eq, inArray, like } from "drizzle-orm";
import { db } from "../../drizzle/db.js";
import {
  answerEvaluations,
  chatConversations,
  cvDocuments,
  cvs,
  interviewAnswers,
  interviewSessions,
  jobProfiles,
  liveInterviewResults,
  userProfiles,
  users,
  type CvBuilderContent,
  type LiveInterviewResultJson,
} from "../../drizzle/schema.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validateName } from "../lib/validation.js";
import {
  LIVE_TITLE_PREFIX,
  coachModeFromTitle,
  targetRoleFromTitle,
} from "../lib/liveInterview.js";
import { resultJsonOf, summarizeResult } from "./liveInterview.js";
import {
  isCurrentStatus,
  isExperienceLevel,
  profileCompletion,
} from "../lib/profileCompletion.js";

const router = Router();

function userIdOf(req: Request): number | null {
  return req.user?.id ?? null;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** MariaDB can hand JSON columns back as strings — parse defensively. */
function jsonOf<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return raw as T;
}

function stringList(raw: unknown): string[] {
  const parsed = jsonOf<unknown>(raw);
  return Array.isArray(parsed)
    ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
}

// ---------------------------------------------------------------------------
// Profile-details validation (pure — unit-tested in profile.test.ts)
// ---------------------------------------------------------------------------

export interface ProfileDetailsInput {
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  country?: string | null;
  city?: string | null;
  education?: string | null;
  experienceLevel?: string | null;
  targetRole?: string | null;
  industry?: string | null;
  currentStatus?: string | null;
  currentPost?: string | null;
  currentJobTitle?: string | null;
  skills?: string[];
  linkedinUrl?: string | null;
  githubUrl?: string | null;
  portfolioUrl?: string | null;
  notificationsEnabled?: boolean;
}

const TEXT_LIMITS: Array<[keyof ProfileDetailsInput, number, string]> = [
  ["phone", 64, "Phone"],
  ["country", 120, "Country"],
  ["city", 120, "City"],
  ["education", 255, "Education"],
  ["experienceLevel", 64, "Experience level"],
  ["targetRole", 255, "Target role"],
  ["industry", 255, "Industry"],
  ["currentPost", 255, "Current post"],
  ["currentJobTitle", 255, "Current job title"],
  ["linkedinUrl", 512, "LinkedIn link"],
  ["githubUrl", 512, "GitHub link"],
  ["portfolioUrl", 512, "Portfolio link"],
];

const URL_FIELDS = new Set(["linkedinUrl", "githubUrl", "portfolioUrl"]);

/** Validate a PUT /profile body. Returns { value } or { error }. */
export function validateProfileInput(
  body: unknown
): { value: ProfileDetailsInput } | { error: string } {
  if (typeof body !== "object" || body === null) {
    return { error: "Invalid request body." };
  }
  const b = body as Record<string, unknown>;
  const value: ProfileDetailsInput = {};

  for (const key of ["firstName", "lastName"] as const) {
    if (b[key] === undefined) continue;
    if (typeof b[key] !== "string" || (b[key] as string).trim().length > 80) {
      return { error: `${key === "firstName" ? "First" : "Last"} name must be at most 80 characters.` };
    }
    value[key] = (b[key] as string).trim();
  }
  if (value.firstName !== undefined && value.firstName.length === 0) {
    return { error: "First name is required." };
  }

  for (const [key, limit, label] of TEXT_LIMITS) {
    if (b[key] === undefined) continue;
    const raw = b[key];
    if (raw !== null && typeof raw !== "string") {
      return { error: `${label} must be text.` };
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text.length > limit) {
      return { error: `${label} must be at most ${limit} characters.` };
    }
    if (text && URL_FIELDS.has(key)) {
      let ok = false;
      try {
        const u = new URL(text);
        ok = u.protocol === "http:" || u.protocol === "https:";
      } catch {
        ok = false;
      }
      if (!ok) return { error: `${label} must be a valid http(s) link.` };
    }
    (value as Record<string, unknown>)[key] = text || null;
  }

  if (b.skills !== undefined) {
    if (!Array.isArray(b.skills)) return { error: "Skills must be a list." };
    if (b.skills.length > 50) return { error: "Skills can have at most 50 entries." };
    const skills: string[] = [];
    for (const s of b.skills) {
      if (typeof s !== "string" || s.trim().length === 0 || s.trim().length > 80) {
        return { error: "Each skill must be 1–80 characters." };
      }
      if (!skills.some((x) => x.toLowerCase() === s.trim().toLowerCase())) {
        skills.push(s.trim());
      }
    }
    value.skills = skills;
  }

  // Dropdown fields (2026-12-21): only the listed options, never free
  // text. Blank clears the field (profile becomes incomplete again).
  if (b.currentStatus !== undefined) {
    if (b.currentStatus !== null && b.currentStatus !== "" && !isCurrentStatus(b.currentStatus)) {
      return { error: "Current status must be chosen from the list." };
    }
    value.currentStatus = (b.currentStatus as string | null) || null;
  }
  if (value.experienceLevel) {
    if (!isExperienceLevel(value.experienceLevel)) {
      return { error: "Experience level must be chosen from the list." };
    }
  }

  if (b.notificationsEnabled !== undefined) {
    if (typeof b.notificationsEnabled !== "boolean") {
      return { error: "Notification preference must be true or false." };
    }
    value.notificationsEnabled = b.notificationsEnabled;
  }

  if (Object.keys(value).length === 0) {
    return { error: "Nothing to update." };
  }
  return { value };
}

/** % of a saved job's required skills the user already has (null = no list). */
export function jobMatchPercent(required: string[], have: string[]): number | null {
  if (required.length === 0) return null;
  const haveSet = new Set(have.map((s) => s.trim().toLowerCase()));
  const matched = required.filter((s) => haveSet.has(s.trim().toLowerCase())).length;
  return Math.round((matched / required.length) * 100);
}

// ---------------------------------------------------------------------------
// Aggregation helpers
// ---------------------------------------------------------------------------

async function loadProfileRow(userId: number) {
  const rows = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

function publicDetails(
  user: typeof users.$inferSelect,
  profile: typeof userProfiles.$inferSelect | null
) {
  return {
    id: user.id,
    name: user.name,
    firstName: user.firstName ?? "",
    lastName: user.lastName ?? "",
    email: user.email,
    role: user.role,
    memberSince: iso(user.createdAt),
    phone: profile?.phone ?? "",
    country: profile?.country ?? "",
    city: profile?.city ?? "",
    education: profile?.education ?? "",
    experienceLevel: profile?.experienceLevel ?? "",
    targetRole: profile?.targetRole ?? "",
    industry: profile?.industry ?? "",
    // Legacy Sara defaults for the Practice page (Mentor UI removed
    // 2026-12-21; saved values still apply, coach/English otherwise).
    mentorMode: profile?.mentorMode ?? "",
    mentorLanguage: profile?.mentorLanguage ?? "",
    currentStatus: profile?.currentStatus ?? "",
    currentPost: profile?.currentPost ?? "",
    currentJobTitle: profile?.currentJobTitle ?? "",
    skills: stringList(profile?.skills),
    completion: profileCompletion({
      country: profile?.country,
      city: profile?.city,
      education: profile?.education,
      currentStatus: profile?.currentStatus,
      currentPost: profile?.currentPost,
      experienceLevel: profile?.experienceLevel,
      industry: profile?.industry,
      skills: stringList(profile?.skills),
    }),
    linkedinUrl: profile?.linkedinUrl ?? "",
    githubUrl: profile?.githubUrl ?? "",
    portfolioUrl: profile?.portfolioUrl ?? "",
    notificationsEnabled: profile?.notificationsEnabled ?? true,
    defaultCvId: profile?.defaultCvId ?? null,
  };
}

export interface ProfileInterview {
  key: string;
  source: "live" | "text";
  sessionId: number;
  resultId: number | null;
  role: string;
  date: string | null;
  inputMode: "voice" | "text" | "both" | null;
  coachMode: string | null;
  /** Setup-form fields (migration 0024); null on older sessions. */
  positionLevel: string | null;
  sessionLanguage: string | null;
  targetJob: string | null;
  score: number | null;
  status: "completed" | "in-progress";
  answerCount: number | null;
  /** Saved setup form (migration 0024) for one-tap restart from the
   *  Practice page; null when the session saved no setup form. */
  restart: {
    mode: string;
    role: string;
    targetJob: string | null;
    positionLevel: string | null;
    sessionLanguage: string | null;
    skills: string[];
    currentJobTitle: string | null;
    company: string | null;
    jobDescription: string | null;
    practiceFocus: string | null;
    cvId: number | null;
  } | null;
}

async function loadDashboard(userId: number) {
  const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = userRows[0] ?? null;
  if (!user) return null;
  const profile = await loadProfileRow(userId);

  const [liveSessions, resultRows, legacySessions, uploaded, documents, jobs] =
    await Promise.all([
      db
        .select()
        .from(chatConversations)
        .where(
          and(
            eq(chatConversations.userId, userId),
            like(chatConversations.title, `${LIVE_TITLE_PREFIX}%`)
          )
        )
        .orderBy(desc(chatConversations.createdAt), desc(chatConversations.id)),
      db
        .select()
        .from(liveInterviewResults)
        .where(eq(liveInterviewResults.userId, userId))
        .orderBy(desc(liveInterviewResults.createdAt), desc(liveInterviewResults.id)),
      db
        .select()
        .from(interviewSessions)
        .where(eq(interviewSessions.userId, userId))
        .orderBy(desc(interviewSessions.createdAt), desc(interviewSessions.id)),
      db.select().from(cvs).where(eq(cvs.userId, userId)).orderBy(desc(cvs.createdAt), desc(cvs.id)),
      db
        .select()
        .from(cvDocuments)
        .where(eq(cvDocuments.userId, userId))
        .orderBy(desc(cvDocuments.updatedAt), desc(cvDocuments.id)),
      db
        .select()
        .from(jobProfiles)
        .where(eq(jobProfiles.userId, userId))
        .orderBy(desc(jobProfiles.createdAt), desc(jobProfiles.id)),
    ]);

  const resultBySession = new Map(resultRows.map((r) => [r.conversationId, r] as const));

  const interviews: ProfileInterview[] = [];
  for (const s of liveSessions) {
    const coachMode = coachModeFromTitle(s.title);
    if (coachMode === "friend") continue; // friend chat is not an interview
    const result = resultBySession.get(s.id) ?? null;
    const summary = result ? summarizeResult(result) : null;
    interviews.push({
      key: `live-${s.id}`,
      source: "live",
      sessionId: s.id,
      resultId: result?.id ?? null,
      role: result?.targetRole || targetRoleFromTitle(s.title) || "Mock interview",
      date: iso(result?.createdAt ?? s.createdAt),
      inputMode:
        s.inputMode === "voice" || s.inputMode === "text" || s.inputMode === "both"
          ? s.inputMode
          : null,
      coachMode,
      positionLevel: s.positionLevel ?? null,
      sessionLanguage: s.sessionLanguage ?? null,
      targetJob: s.targetJob ?? null,
      score: summary?.readiness ?? null,
      status: result ? "completed" : "in-progress",
      answerCount: summary?.answerCount ?? null,
      restart: s.sessionMode
        ? {
            mode: s.sessionMode,
            role: result?.targetRole || targetRoleFromTitle(s.title) || "",
            targetJob: s.targetJob ?? null,
            positionLevel: s.positionLevel ?? null,
            sessionLanguage: s.sessionLanguage ?? null,
            skills: Array.isArray(s.sessionSkills) ? s.sessionSkills : [],
            currentJobTitle: s.currentJobTitle ?? null,
            company: s.company ?? null,
            jobDescription: s.jobDescription ?? null,
            practiceFocus: s.practiceFocus ?? null,
            cvId: s.cvId ?? null,
          }
        : null,
    });
  }

  // Legacy text interviews: average the stored answer evaluations (1–5 → %).
  if (legacySessions.length > 0) {
    const sessionIds = legacySessions.map((s) => s.id);
    const answers = await db
      .select({ id: interviewAnswers.id, sessionId: interviewAnswers.sessionId })
      .from(interviewAnswers)
      .where(inArray(interviewAnswers.sessionId, sessionIds));
    const evals =
      answers.length > 0
        ? await db
            .select()
            .from(answerEvaluations)
            .where(inArray(answerEvaluations.answerId, answers.map((a) => a.id)))
        : [];
    const sessionOfAnswer = new Map(answers.map((a) => [a.id, a.sessionId] as const));
    const scoresBySession = new Map<number, number[]>();
    for (const e of evals) {
      const sid = sessionOfAnswer.get(e.answerId);
      const overall = e.overallScore === null ? NaN : Number(e.overallScore);
      if (sid && Number.isFinite(overall)) {
        const list = scoresBySession.get(sid) ?? [];
        list.push(Math.round((overall / 5) * 100));
        scoresBySession.set(sid, list);
      }
    }
    const jobTitle = new Map(jobs.map((j) => [j.id, j.title] as const));
    for (const s of legacySessions) {
      const scores = scoresBySession.get(s.id) ?? [];
      interviews.push({
        key: `text-${s.id}`,
        source: "text",
        sessionId: s.id,
        resultId: null,
        role: (s.jobProfileId ? jobTitle.get(s.jobProfileId) : undefined) || "Mock interview",
        date: iso(s.completedAt ?? s.createdAt),
        inputMode: "text",
        coachMode: null,
        positionLevel: null,
        sessionLanguage: null,
        targetJob: null,
        score: scores.length
          ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
          : null,
        status: s.status === "completed" ? "completed" : "in-progress",
        answerCount: answers.filter((a) => a.sessionId === s.id).length || null,
        restart: null,
      });
    }
  }
  interviews.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

  const scored = interviews.filter((i) => i.score !== null).map((i) => i.score as number);
  const details = publicDetails(user, profile);
  const defaultCvId =
    details.defaultCvId !== null &&
    uploaded.some((c) => c.id === details.defaultCvId && c.status === "ready")
      ? details.defaultCvId
      : null;

  // Skills the user demonstrably has: saved profile skills + CV skills.
  const haveSkills = new Set<string>(details.skills);
  for (const c of uploaded) {
    const fields = jsonOf<{ skills?: unknown }>(c.userCorrectedJson ?? c.parsedJson);
    for (const s of stringList(fields?.skills)) haveSkills.add(s);
  }
  for (const d of documents) {
    const content = jsonOf<CvBuilderContent>(d.content);
    for (const s of stringList(content?.skills)) haveSkills.add(s);
  }

  // Progress + skills from the real saved results (newest first).
  const strong = new Map<string, number>();
  const improve = new Map<string, number>();
  for (const r of resultRows) {
    const json = resultJsonOf(r) as LiveInterviewResultJson | null;
    const gap = Array.isArray(json?.skillGap) ? json.skillGap : [];
    for (const g of gap) {
      if (!g || typeof g.skill !== "string" || g.skill.trim() === "") continue;
      const bucket = g.status === "missing" ? improve : strong;
      bucket.set(g.skill, (bucket.get(g.skill) ?? 0) + 1);
    }
  }
  const topSkills = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([skill]) => skill);

  const latestResult = resultRows[0] ? resultJsonOf(resultRows[0]) : null;
  const latestDocContent = documents[0] ? jsonOf<CvBuilderContent>(documents[0].content) : null;

  return {
    profile: {
      ...details,
      defaultCvId,
      // Header target role falls back to real activity when not saved yet.
      displayTargetRole:
        details.targetRole ||
        latestResult?.targetRole ||
        latestDocContent?.targetRole ||
        "",
    },
    stats: {
      totalInterviews: interviews.length,
      completedInterviews: interviews.filter((i) => i.status === "completed").length,
      averageScore: scored.length
        ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length)
        : null,
      bestScore: scored.length ? Math.max(...scored) : null,
      totalCvs: uploaded.length + documents.length,
      lastPracticeDate: interviews[0]?.date ?? null,
    },
    interviews: interviews.slice(0, 50),
    uploadedCvs: uploaded.map((c) => ({
      id: c.id,
      filename: c.originalFilename,
      status: c.status,
      fileSize: c.fileSize,
      createdAt: iso(c.createdAt),
      updatedAt: iso(c.updatedAt),
      isDefault: c.id === defaultCvId,
      skills: stringList(
        jsonOf<{ skills?: unknown }>(c.userCorrectedJson ?? c.parsedJson)?.skills
      ),
    })),
    builderCvs: documents.map((d) => {
      const content = jsonOf<CvBuilderContent>(d.content);
      return {
        id: d.id,
        title: d.title,
        template: d.template,
        targetRole: content?.targetRole ?? "",
        // Setup form: a built resume made from an uploaded CV can be
        // picked for a session through that CV; skills seed the form.
        sourceCvId: typeof content?.sourceCvId === "number" ? content.sourceCvId : null,
        skills: stringList(content?.skills),
        createdAt: iso(d.createdAt),
        updatedAt: iso(d.updatedAt),
      };
    }),
    savedJobs: jobs.map((j) => {
      const required = stringList(j.requiredSkills);
      return {
        id: j.id,
        title: j.title,
        company: j.company ?? "",
        description: j.description ?? "",
        requiredSkills: required,
        matchPercent: jobMatchPercent(required, [...haveSkills]),
        createdAt: iso(j.createdAt),
        updatedAt: iso(j.updatedAt),
      };
    }),
    progress: {
      points: interviews
        .filter((i) => i.score !== null && i.date)
        .slice(0, 10)
        .reverse()
        .map((i) => ({ date: i.date as string, score: i.score as number, role: i.role })),
      strongSkills: topSkills(strong),
      improveSkills: topSkills(improve),
    },
  };
}

// ---------------------------------------------------------------------------
// Routes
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
    const dashboard = await loadDashboard(userId);
    if (!dashboard) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    res.status(200).json(dashboard);
  })
);

router.put(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const checked = validateProfileInput(req.body);
    if ("error" in checked) {
      res.status(400).json({ error: checked.error });
      return;
    }
    const v = checked.value;
    const userRows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const user = userRows[0] ?? null;
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    if (v.firstName !== undefined || v.lastName !== undefined) {
      const firstName = v.firstName ?? user.firstName ?? "";
      const lastName = v.lastName ?? user.lastName ?? "";
      const name = `${firstName} ${lastName}`.trim();
      const nameError = validateName(name);
      if (nameError) {
        res.status(400).json({ error: nameError });
        return;
      }
      await db
        .update(users)
        .set({ firstName, lastName, name })
        .where(eq(users.id, userId));
    }

    const { firstName: _f, lastName: _l, ...detailFields } = v;
    if (Object.keys(detailFields).length > 0) {
      await db
        .insert(userProfiles)
        .values({ userId, ...detailFields })
        .onDuplicateKeyUpdate({ set: detailFields });
    }

    const dashboard = await loadDashboard(userId);
    res.status(200).json(dashboard);
  })
);

router.patch(
  "/default-cv",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = userIdOf(req);
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const cvId = (req.body as { cvId?: unknown } | undefined)?.cvId;
    if (cvId !== null && (typeof cvId !== "number" || !Number.isInteger(cvId) || cvId <= 0)) {
      res.status(400).json({ error: "cvId must be a positive integer or null." });
      return;
    }
    if (typeof cvId === "number") {
      const rows = await db
        .select({ id: cvs.id, status: cvs.status })
        .from(cvs)
        .where(and(eq(cvs.id, cvId), eq(cvs.userId, userId)))
        .limit(1);
      if (!rows[0]) {
        res.status(404).json({ error: "CV not found." });
        return;
      }
      if (rows[0].status !== "ready") {
        res.status(400).json({ error: "Only a ready CV can be your default CV." });
        return;
      }
    }
    await db
      .insert(userProfiles)
      .values({ userId, defaultCvId: cvId })
      .onDuplicateKeyUpdate({ set: { defaultCvId: cvId } });
    const dashboard = await loadDashboard(userId);
    res.status(200).json(dashboard);
  })
);

export default router;
