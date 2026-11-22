/**
 * Evaluation service — Phase 3 (evaluation layer).
 *
 * Single entry point for one interview turn's evaluation + turn decision:
 * `processTurnEvaluation(payload)` runs ONE merged Gemini call returning the
 * six-field rubric AND the turn decision (shouldCompleteSession /
 * adaptiveFollowUpQuestion), under a strict responseSchema.
 *
 * PROVIDER SELECTION (same rules as server/ai/config.ts):
 * - Gemini configured (AI_PROVIDER=gemini + GEMINI_API_KEY, AI_MODE !=
 *   force-template) → real LLM rubric, isAiGenerated: true.
 * - Anything else, or any Gemini failure (quota, timeout, malformed JSON)
 *   → the deterministic template evaluator's real heuristic scores plus a
 *   clearly-labelled failsafe rubric, isAiGenerated: false. The stored row's
 *   provider is "template" and the dashboard labels it as fallback — a
 *   fallback score is NEVER presented as AI-generated.
 *
 * TOKEN EFFICIENCY: the prompt carries only the condensed CV Skills Matrix
 * (built once per turn from the parsed CV — never raw CV text), the last
 * few turns, and aggregated session metrics. Full history is never sent.
 *
 * SAMPLE-CODE MAPPING (the user's reference code used illustrative names):
 * - `src/services/evaluationService.ts` → this file
 *   (server/ai/evaluationService.ts)
 * - `src/db/schema.ts` → drizzle/schema.ts
 * - `interviewEvaluations` → answer_evaluations; `interviewTurns` →
 *   interview_answers (there is no interview_turns table)
 * - `parsedCvText` → cvs.parsedJson / userCorrectedJson (pure-JS parser)
 * - `targetJobRole` → jobProfiles.title (+ company / description)
 */
import { activeProviderName, resolveAiConfig } from "./config.js";
import { AIError } from "./errors.js";
import {
  GeminiAnswerEvaluator,
  rubricToEvaluationResult,
  type GeminiClientLike,
} from "./geminiProvider.js";
import { TemplateAnswerEvaluator } from "./templateProvider.js";
import type {
  EvaluationInput,
  EvaluationResult,
  TurnEvaluationInput,
  TurnMessage,
  TurnRubric,
} from "./types.js";
import type { CvFields } from "../../drizzle/schema.js";
import type { CommunicationProfile } from "../lib/communicationProfile.js";

/** Input to one merged turn evaluation (reference payload shape). */
export interface TurnEvaluationPayload {
  question: string;
  category: TurnEvaluationInput["category"];
  answerText: string;
  rubricHints: string[];
  /** Target role, e.g. "Frontend Developer at Acme". "" when unknown. */
  jobRole: string;
  /** Candidate display name from the authenticated user profile. */
  candidateName?: string;
  /** Condensed CV Skills Matrix ("" when no CV attached). */
  skillsMatrix: string;
  /** Last few turns, chronological, most recent last (cap ~5 messages). */
  truncatedHistory: TurnMessage[];
  /** Aggregated metrics, e.g. "Answered 2 of 5 · mean score 3.50". */
  sessionMetrics: string;
  /** Language the candidate answered in (drives the language-zone rule). */
  responseLanguage?: string;
  /** Language feedback is written in. */
  feedbackLanguage?: string;
  /** Language used for scoring. */
  evaluationLanguage?: string;
  /**
   * Batch F: the user's communication profile (tone/length shape the
   * feedback fields). Passed through to TurnEvaluationInput as-is.
   */
  communicationProfile?: CommunicationProfile;
  /**
   * Batch F: derived memory context (explicit items + recent practice
   * recap). Passed through to TurnEvaluationInput as-is.
   */
  memoryContext?: string;
}

/** What the router stores and returns for one turn. */
export interface TurnEvaluationOutcome {
  /** The merged rubric + turn decision. */
  data: TurnRubric;
  /** Legacy-shaped evaluation row (scores / feedbackText / strengths /
   * improvements) ready to insert into answer_evaluations. */
  evaluation: EvaluationResult;
  /** True only when a real Gemini call produced `data`. */
  isAiGenerated: boolean;
  /** True when Gemini was attempted and failed (template filled in). */
  usedFallback: boolean;
  /** Why the fallback ran (null when Gemini succeeded or was not configured). */
  fallbackReason: "quota" | "config" | "response" | "network" | null;
}

/** Failsafe completion rule: complete when this many prior turns exist. */
export const FAILSAFE_HISTORY_LIMIT = 5;
/** Max prior messages sent to the model per turn (token cap). */
export const MAX_HISTORY_MESSAGES = 5;
/** Max characters kept per history message (token cap). */
export const MAX_HISTORY_MESSAGE_CHARS = 400;
/** Max characters of the condensed CV matrix sent per turn (token cap). */
export const MAX_MATRIX_CHARS = 1200;

function fallbackReasonOf(err: AIError): TurnEvaluationOutcome["fallbackReason"] {
  const msg = err.message.toLowerCase();
  if (msg.includes("quota") || msg.includes("rate limit")) return "quota";
  if (msg.includes("not configured") || msg.includes("api key")) return "config";
  if (
    msg.includes("fetch failed") ||
    msg.includes("network") ||
    msg.includes("econn") ||
    msg.includes("timeout")
  )
    return "network";
  return "response";
}

/**
 * Failsafe rubric used when Gemini is unavailable or its output is invalid.
 * Task 08 (N-1): honest by construction — semanticScore is null, because
 * the template engine makes no semantic judgment and no number is
 * invented. (The old code used a hardcoded neutral 5 here, which the
 * report UI then displayed as an "AI rubric" score.) The text fields say
 * plainly that no AI judgment was made, and the decision follows the
 * failsafe completion rule (complete once enough prior turns exist). The
 * router only honors the decision fields when isAiGenerated is true, so
 * template-mode sessions keep their fixed question sequence.
 */
export function buildFallbackRubric(historyLength: number): TurnRubric {
  return {
    semanticScore: null,
    technicalAccuracy:
      "Evaluated by the built-in practice engine (demo mode) — no AI provider is configured, so no semantic judgment was made.",
    missingConcepts: [],
    communicationFeedback:
      "Evaluated by the built-in practice engine (demo mode).",
    improvementSuggestions:
      "Configure Gemini (AI_PROVIDER=gemini and GEMINI_API_KEY) for rubric-based semantic feedback.",
    suggestedAnswer: "",
    shouldCompleteSession: historyLength >= FAILSAFE_HISTORY_LIMIT,
    adaptiveFollowUpQuestion: "",
  };
}

/**
 * Condense parsed CV fields into a short Skills Matrix string for the
 * prompt. Derived per turn from the stored parsed JSON (cheap, local) —
 * the matrix is never a raw CV dump and needs no extra table. Returns ""
 * when there is nothing usable (no CV attached or empty fields).
 */
export function buildCvSkillsMatrix(
  fields: CvFields | null | undefined
): string {
  if (!fields) return "";
  const lines: string[] = [];
  if (fields.name) lines.push(`Candidate: ${fields.name}`);
  const skills = (fields.skills ?? []).filter(Boolean).slice(0, 20);
  if (skills.length > 0) lines.push(`Skills: ${skills.join(", ")}`);
  const education = (fields.education ?? []).filter(Boolean).slice(0, 5);
  if (education.length > 0) lines.push(`Education: ${education.join("; ")}`);
  if (typeof fields.experienceYears === "number") {
    lines.push(`Experience: ${fields.experienceYears} years`);
  }
  return lines.join("\n").slice(0, MAX_MATRIX_CHARS);
}

/**
 * Flatten prior Q/A exchanges into the last few {role, content} messages,
 * chronological, most recent last. Each message is truncated so one long
 * answer cannot blow up the prompt.
 */
export function toTruncatedHistory(
  prior: Array<{ questionText: string; answerText: string }>,
  limit: number = MAX_HISTORY_MESSAGES
): TurnMessage[] {
  const messages: TurnMessage[] = [];
  for (const turn of prior) {
    messages.push({
      role: "interviewer",
      content: turn.questionText.slice(0, MAX_HISTORY_MESSAGE_CHARS),
    });
    messages.push({
      role: "candidate",
      content: turn.answerText.slice(0, MAX_HISTORY_MESSAGE_CHARS),
    });
  }
  return messages.slice(-limit);
}

/** One-line aggregated metrics for the prompt (no per-turn detail). */
export function buildSessionMetrics(
  answered: number,
  total: number,
  meanScore: number | null
): string {
  const mean =
    meanScore === null ? "no scores yet" : `mean score ${meanScore.toFixed(2)}`;
  return `Answered ${answered} of ${total} · ${mean}.`;
}

function toEvaluationInput(input: TurnEvaluationInput): EvaluationInput {
  return {
    question: input.question,
    category: input.category,
    answerText: input.answerText,
    rubricHints: input.rubricHints,
    feedbackLanguage: input.feedbackLanguage,
    evaluationLanguage: input.evaluationLanguage,
  };
}

/**
 * Run one turn's evaluation + decision.
 *
 * - Gemini configured → merged call; any AIError (quota, timeout, bad
 *   response) falls through to the template fallback below.
 * - Template mode or Gemini failure → template evaluator's real heuristic
 *   scores + the failsafe rubric, isAiGenerated: false.
 * - Non-AIError throwables (programming bugs) propagate — the router marks
 *   the session failed instead of silently storing a bogus evaluation.
 *
 * `deps.env` lets tests select the provider without touching process.env;
 * `deps.client` injects a fake Gemini client (tests only — never a real
 * key, never the network).
 */
export async function processTurnEvaluation(
  payload: TurnEvaluationPayload,
  deps: { client?: GeminiClientLike; env?: NodeJS.ProcessEnv } = {}
): Promise<TurnEvaluationOutcome> {
  const input: TurnEvaluationInput = { ...payload };
  const env = deps.env ?? process.env;

  if (activeProviderName(env) === "gemini") {
    try {
      const { apiKey, model } = resolveAiConfig(env);
      // apiKey is non-null here: activeProviderName() already checked it.
      const evaluator = new GeminiAnswerEvaluator({
        apiKey: apiKey as string,
        model,
        client: deps.client,
      });
      const rubric = await evaluator.evaluateTurn(input);
      return {
        data: rubric,
        evaluation: rubricToEvaluationResult(rubric),
        isAiGenerated: true,
        usedFallback: false,
        fallbackReason: null,
      };
    } catch (err) {
      if (!(err instanceof AIError)) throw err;
      const reason = fallbackReasonOf(err);
      return fallbackOutcome(input, reason);
    }
  }
  return fallbackOutcome(input, null);
}

async function fallbackOutcome(
  input: TurnEvaluationInput,
  reason: TurnEvaluationOutcome["fallbackReason"]
): Promise<TurnEvaluationOutcome> {
  const template = new TemplateAnswerEvaluator();
  const templateResult = await template.evaluate(toEvaluationInput(input));
  const rubric = buildFallbackRubric(input.truncatedHistory.length);
  const { shouldCompleteSession, adaptiveFollowUpQuestion, ...rubricOnly } =
    rubric;
  const evaluation: EvaluationResult = {
    ...templateResult,
    scores: {
      ...templateResult.scores,
      // Task 08 (N-1): no semantic score on template rows — null, never
      // the old hardcoded 5. TemplateResult itself never sets
      // semanticScore; omitting it here keeps it absent (undefined).
      rubric: rubricOnly,
      isAiGenerated: false,
    },
    rubric: rubricOnly,
    shouldCompleteSession,
    adaptiveFollowUpQuestion,
  };
  return {
    data: rubric,
    evaluation,
    isAiGenerated: false,
    usedFallback: reason !== null,
    fallbackReason: reason,
  };
}
