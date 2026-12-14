/**
 * Skills Agent — targeted drills, one skill at a time.
 *
 * Each skill is a fixed, real drill definition: a goal, three practice
 * prompts and three concrete tips written for MockMate. Nothing here is a
 * placeholder and nothing is copied from any other product — the prompts
 * are MockMate's own interview-prep content.
 *
 * Feedback has two engines, honestly labelled:
 * - "gemini": the existing Gemini chat provider (chatReply) with a
 *   drill-specific prompt, only when GEMINI_API_KEY is configured.
 * - "template": a deterministic heuristic on the candidate's own answer
 *   (word count, STAR coverage, filler count) — labelled template, never
 *   presented as AI feedback.
 */

export type SkillId = "star" | "dont-know" | "confidence" | "assertiveness" | "scope";

export interface SkillDefinition {
  id: SkillId;
  title: string;
  goal: string;
  tips: string[];
  prompts: string[];
}

export const SKILLS: SkillDefinition[] = [
  {
    id: "star",
    title: "STAR answers",
    goal: "Structure every behavioural answer as Situation, Task, Action, Result in 1–2 minutes.",
    tips: [
      "Open with one headline sentence: the situation and what was at stake.",
      "Spend most of your time on the Action — what you personally did, not what the team did.",
      "Close with a measurable Result: a number, a time saved, or an outcome shipped.",
    ],
    prompts: [
      "Tell me about a time you fixed a bug that was blocking a release.",
      "Describe a project where you had to learn something new under a deadline.",
      "Tell me about a disagreement with a teammate and how you resolved it.",
    ],
  },
  {
    id: "dont-know",
    title: "Answering “I don't know”",
    goal: "Stay honest and useful when you do not know the answer, instead of guessing or freezing.",
    tips: [
      "Say plainly that you do not know, then say what you do know that is adjacent.",
      "Show your reasoning: how you would find out, and what you would check first.",
      "Never invent a fact — a wrong confident answer costs more than an honest gap.",
    ],
    prompts: [
      "How would you design a cache for a million-user app? (Answer even though you have never done it.)",
      "What is the difference between a mutex and a semaphore?",
      "Explain a technology you have never used, using what you know about similar tools.",
    ],
  },
  {
    id: "confidence",
    title: "Confidence",
    goal: "Sound sure of what you know: short sentences, no hedging, no apologising for your experience.",
    tips: [
      "Cut hedging words — “maybe”, “probably”, “I think” — from your first sentence.",
      "Start with your conclusion, then give the evidence.",
      "Speak at a steady pace and finish your sentences instead of trailing off.",
    ],
    prompts: [
      "Why should we hire you for this role?",
      "What is your biggest strength, and give one example that proves it.",
      "Tell me about a time you led something, even a small task.",
    ],
  },
  {
    id: "assertiveness",
    title: "Assertiveness",
    goal: "State your view clearly and respectfully, even when it disagrees with the interviewer.",
    tips: [
      "Use “I” statements: what you decided and why, not what “we” did.",
      "Disagree with reasons, not with volume: “I see it differently because…”.",
      "Ask for what you need: clarification, time to think, or a chance to revisit a point.",
    ],
    prompts: [
      "Your interviewer says your approach is wrong. How do you respond?",
      "Tell me about a time you pushed back on a decision.",
      "What would you change about how your last team worked?",
    ],
  },
  {
    id: "scope",
    title: "Asking about scope",
    goal: "Clarify the question before answering, so your answer hits the real problem.",
    tips: [
      "Repeat the question in your own words to check you understood it.",
      "Ask one scoping question: who is it for, how big, what matters most?",
      "If the question is vague, name the assumption you are answering under.",
    ],
    prompts: [
      "“Build us a chat app.” — ask the interviewer three scoping questions before designing anything.",
      "“How would you improve our website?” — clarify what “improve” means here.",
      "“Design a login system.” — ask about users, scale, and security before you start.",
    ],
  },
];

export function getSkill(id: string): SkillDefinition | null {
  return SKILLS.find((s) => s.id === id) ?? null;
}

/** Deterministic drill rotation: round N picks prompt N mod prompts.length. */
export function drillPrompt(skill: SkillDefinition, round: number): string {
  const index = ((round % skill.prompts.length) + skill.prompts.length) % skill.prompts.length;
  return skill.prompts[index];
}

export interface DrillFeedback {
  provider: "gemini" | "template";
  /** What worked, derived from the answer's real content. */
  strengths: string[];
  /** One concrete next thing to work on. */
  nextStep: string;
  /** The next practice prompt for this skill. */
  nextPrompt: string;
}

/**
 * Template feedback: honest heuristic on the candidate's own answer.
 * Uses word count, STAR coverage and filler count from speechMetrics —
 * never a fake AI score.
 */
export function templateDrillFeedback(
  skill: SkillDefinition,
  round: number,
  metrics: { wordCount: number; starScore: number; fillerCount: number }
): DrillFeedback {
  const strengths: string[] = [];
  if (metrics.wordCount >= 40) strengths.push("Your answer has enough detail to evaluate — good length.");
  if (metrics.starScore >= 3) strengths.push("Your answer covers most of the STAR structure.");
  if (metrics.fillerCount === 0) strengths.push("No filler words — your answer reads cleanly.");
  if (strengths.length === 0) strengths.push("You answered — that is the first step; now build on it.");
  const nextStep =
    metrics.starScore < 4
      ? "Add the missing STAR part: name the Situation, your Task, your Action, and the Result."
      : metrics.fillerCount > 0
        ? "Re-record the same answer without filler words like “um” and “like”."
        : "Tighten the answer: cut it to under 90 seconds of speaking and keep the Result measurable.";
  return {
    provider: "template",
    strengths,
    nextStep,
    nextPrompt: drillPrompt(skill, round + 1),
  };
}

/** Validate a drill request body — pure, testable, no DB. */
export function validateDrillInput(body: unknown): {
  ok: boolean;
  value?: { skillId: SkillId; answerText?: string; round: number };
  error?: string;
} {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid input." };
  }
  const b = body as { skillId?: unknown; answerText?: unknown; round?: unknown };
  const skill = typeof b.skillId === "string" ? getSkill(b.skillId) : null;
  if (!skill) return { ok: false, error: "skillId must be one of: star, dont-know, confidence, assertiveness, scope." };
  const answerText =
    typeof b.answerText === "string" ? b.answerText.trim().slice(0, 5000) : undefined;
  const round =
    typeof b.round === "number" && Number.isInteger(b.round) && b.round >= 0 ? b.round : 0;
  return { ok: true, value: { skillId: skill.id, answerText, round } };
}
