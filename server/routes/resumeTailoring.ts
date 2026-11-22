/**
 * Resume tailoring API (mounted at /api/v1/resume-tailoring, all endpoints require auth).
 *
 * - POST /analyze → { cvSkills[], jobDescription, targetRole? }
 *   → { targetRole, matchScore, present[], missing[], suggestedOrder[],
 *       suggestions[], jdKeywords[], disclaimer }
 *
 * Pure keyword-overlap computation on the candidate's own CV skills and
 * the job description they pasted — no DB, no LLM call, no invented
 * skills. Rate-limited (20/hr per user) like the other AI-assist routes.
 */
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { aiAssistLimiter } from "../lib/rateLimit.js";
import { tailorResume, validateTailorInput } from "../lib/resumeTailoring.js";

const router = Router();

router.post(
  "/analyze",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.user?.id ?? null;
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rateKey = `resume-tailoring:${userId}`;
    if (aiAssistLimiter.isLimited(rateKey)) {
      res.set("Retry-After", String(aiAssistLimiter.retryAfterSeconds(rateKey)));
      res.status(429).json({ error: "Too many analyses. Please wait a while before trying again." });
      return;
    }
    const parsed = validateTailorInput(req.body);
    if (!parsed.ok || !parsed.value) {
      res.status(400).json({ error: parsed.error ?? "Invalid input." });
      return;
    }
    aiAssistLimiter.record(rateKey);
    res.status(200).json({
      ...tailorResume(parsed.value),
      provider: "template",
    });
  })
);

export default router;
