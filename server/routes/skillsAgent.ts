/**
 * Skills Agent API (mounted at /api/v1/skills-agent, all endpoints require auth).
 *
 * - GET  /skills        → the five drill skills (goal, tips, first prompt)
 * - POST /drill         → { skillId, answerText?, round? }
 *   - no answerText → the next practice prompt for that skill
 *   - with answerText → feedback + the next prompt
 *
 * Feedback engines, honestly labelled:
 * - Gemini configured → chatReply() with a drill-specific prompt,
 *   provider "gemini".
 * - Otherwise → deterministic template feedback on the answer's real
 *   content (word count, STAR coverage, filler count), provider "template".
 * No video, no camera, no third-party data. Rate-limited (20/hr per user)
 * because a drill may make one LLM call.
 */
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { aiAssistLimiter } from "../lib/rateLimit.js";
import { chatReply, isChatConfigured } from "../ai/chatProvider.js";
import { computeSpeechMetrics } from "../lib/speechMetrics.js";
import {
  SKILLS,
  drillPrompt,
  getSkill,
  templateDrillFeedback,
  validateDrillInput,
} from "../ai/skillsAgent.js";

const router = Router();

router.get(
  "/skills",
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.status(200).json({
      skills: SKILLS.map((s) => ({
        id: s.id,
        title: s.title,
        goal: s.goal,
        tips: s.tips,
        firstPrompt: s.prompts[0],
      })),
    });
  })
);

router.post(
  "/drill",
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = req.user?.id ?? null;
    if (userId === null) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const rateKey = `skills-agent:${userId}`;
    if (aiAssistLimiter.isLimited(rateKey)) {
      res.set("Retry-After", String(aiAssistLimiter.retryAfterSeconds(rateKey)));
      res.status(429).json({ error: "Too many drills. Please wait a while before trying again." });
      return;
    }
    const parsed = validateDrillInput(req.body);
    if (!parsed.ok || !parsed.value) {
      res.status(400).json({ error: parsed.error ?? "Invalid input." });
      return;
    }
    aiAssistLimiter.record(rateKey);
    const { skillId, answerText, round } = parsed.value;
    const skill = getSkill(skillId)!;
    const prompt = drillPrompt(skill, round);

    if (!answerText) {
      res.status(200).json({
        skillId: skill.id,
        title: skill.title,
        goal: skill.goal,
        tips: skill.tips,
        prompt,
        round,
        provider: "template",
        note: "Answer the prompt above, then submit it for feedback.",
      });
      return;
    }

    const metrics = computeSpeechMetrics(answerText);
    if (isChatConfigured()) {
      try {
        const reply = await chatReply(
          [
            {
              role: "user",
              content:
                `You are coaching one interview skill: "${skill.title}". Goal: ${skill.goal}. ` +
                `Practice prompt: "${prompt}". The candidate answered: "${answerText}". ` +
                `Reply in at most 5 short lines: 1 strength, 1 concrete thing to improve, and a stronger version of one sentence from their answer. ` +
                `Never invent facts about the candidate. Do not claim this predicts hiring outcomes.`,
            },
          ],
          { language: "en" }
        );
        res.status(200).json({
          skillId: skill.id,
          title: skill.title,
          prompt,
          round,
          provider: "gemini",
          feedback: reply,
          nextPrompt: drillPrompt(skill, round + 1),
        });
        return;
      } catch {
        // Gemini failed — fall through to the honest template feedback below.
      }
    }

    const feedback = templateDrillFeedback(skill, round, {
      wordCount: metrics.wordCount,
      starScore: metrics.star.score,
      fillerCount: metrics.fillerCount,
    });
    res.status(200).json({
      skillId: skill.id,
      title: skill.title,
      prompt,
      round,
      provider: feedback.provider,
      strengths: feedback.strengths,
      nextStep: feedback.nextStep,
      nextPrompt: feedback.nextPrompt,
      speech: metrics,
    });
  })
);

export default router;
