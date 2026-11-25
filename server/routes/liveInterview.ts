/**
 * Live interview API (mounted at /api/v1/live-interview, auth required).
 *
 * - GET  /status                → { provider: "gemini"|"template", model, live }
 * - POST /sessions              → { cvId } → { sessionId, candidateName }
 *                                 (CV must be the caller's and parsed)
 * - POST /sessions/:id/turn     → { content, cvId, urduVoice? } →
 *                                 text/event-stream:
 *                                   event: meta  {provider}
 *                                   event: delta {text}        (many)
 *                                   event: done  {ended, language, questionNumber}
 *                                   event: error {error, code}
 *                                 Empty content = the opening turn (only
 *                                 allowed when the session has no turns).
 * - POST /sessions/:id/finish   → { cvId } → { targetRole, jobs[],
 *                                 skillGap[], provider, disclaimer }
 *
 * The live VOICE call runs over a WebSocket (server/routes/liveVoice.ts)
 * and saves its turns into the same session; /turn is the text fallback.
 *
 * No submit button in the UI: the browser auto-sends after a silence.
 * No mid-interview feedback: the interviewer prompt forbids it.
 * Template mode (no Gemini key) is labelled honestly via `provider`.
 * Every :id route answers 404 for missing / other user's / non-live rows.
 */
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
  buildChatContents,
  buildInterviewTopics,
  buildQuestionPlan,
  buildSkillGapPrompt,
  buildTextSystemInstruction,
  candidateFirstName,
  countInterviewerTurns,
  createEndMarkerFilter,
  inferTargetRole,
  interviewPhase,
  groundJobs,
  jobRecommendations,
  mergeJobs,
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
import type { CvFields } from "../../drizzle/schema.js";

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
  const cv = new Set(cvSkills.map((s) => s.toLowerCase()));
  const ev = new Set(shown.map((s) => s.toLowerCase()));
  const rank: Record<SkillGapStatus, number> = {
    missing: 0,
    "shown-in-interview": 1,
    "on-cv": 2,
  };
  return required
    .map((skill) => {
      const k = skill.toLowerCase();
      const status: SkillGapStatus = cv.has(k)
        ? "on-cv"
        : ev.has(k)
          ? "shown-in-interview"
          : "missing";
      const tip = status === "missing" ? tips[k] : undefined;
      return tip ? { skill, status, tip } : { skill, status };
    })
    .sort((a, b) => rank[a.status] - rank[b.status]);
}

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
    const sessionId = await store.createSession(
      userId,
      `${LIVE_TITLE_PREFIX} — ${name}`
    );
    res.status(201).json({ sessionId, candidateName: name });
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
      userTurnId = await store.insertTurn(id, "user", input.content);
      turns.push({ role: "candidate", content: input.content });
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
    try {
      if (gemini) {
        const filter = createEndMarkerFilter();
        const system = buildTextSystemInstruction({
          candidateName: name,
          cvMatrix: buildCvSkillsMatrix(fields),
          topics: buildInterviewTopics(fields),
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
            if (out && !aborted) {
              replyText += out;
              sse(res, "delta", { text: out });
            }
          },
          { isAborted: () => aborted }
        );
        const tail = filter.flush();
        if (tail && !aborted) {
          replyText += tail;
          sse(res, "delta", { text: tail });
        }
        ended = filter.ended || phase === "closing";
      } else {
        const t = templateInterviewerReply({
          candidateName: name,
          plan: buildQuestionPlan(fields),
          turns,
          phase,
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
        sse(res, "error", { error: turnErrorMessage(err), code });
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
    const cvSkills = fields?.skills ?? [];
    const turns = toLiveTurns(await store.listTurns(id));
    let jobs = jobRecommendations(fields, turns, 3);
    let tips: Record<string, string> = {};

    let provider: "gemini" | "template" = "template";
    let targetRole = inferTargetRole(fields, turns);
    let required = requiredSkillsForRole(targetRole);
    let shown = skillsMentioned(turns, required);
    if (isGeminiConfigured()) {
      try {
        const raw = await analyzeSkillGapRaw(
          buildSkillGapPrompt({ cvMatrix: buildCvSkillsMatrix(fields), turns })
        );
        const parsed = parseGeminiSkillGap(raw);
        if (parsed) {
          provider = "gemini";
          targetRole = parsed.targetRole;
          required = parsed.requiredSkills;
          shown = parsed.shownInInterview;
          tips = parsed.tips;
          jobs = mergeJobs(groundJobs(parsed.jobs, cvSkills, turns), jobs, 3);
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
    res.json({
      targetRole,
      jobs,
      skillGap: classifySkills(required, cvSkills, shown, tips),
      provider,
      disclaimer: LIVE_SKILL_GAP_DISCLAIMER,
    });
  })
);

export default router;
