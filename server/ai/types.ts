/**
 * AI provider interfaces for the interview loop.
 *
 * The v1 implementation behind these interfaces is the deterministic,
 * honestly-labeled template provider (server/ai/templateProvider.ts).
 * A real LLM provider can replace it later by implementing these two
 * interfaces — call sites (server/routes/interviews.ts) never change.
 */
import type {
  EvaluationScores,
  RubricEvaluation,
} from "../../drizzle/schema.js";
import type { CommunicationProfile } from "../lib/communicationProfile.js";

export type QuestionCategory =
  | "introduction"
  | "technical"
  | "behavioral"
  | "situational";

/** One generated interview question with its evaluation rubric hints. */
export interface GeneratedQuestion {
  category: QuestionCategory;
  text: string;
  rubricHints: string[];
}

export interface QuestionGenerationInput {
  jobTitle: string;
  requiredSkills: string[];
  cvSkills: string[];
  count: number;
  /**
   * Phase D: selects the question bank. "en" → 40-question English bank;
   * "ur" / "roman-ur" → 10-question localized banks (introduction +
   * behavioral); technical questions stay English (documented limitation in
   * server/lib/languages.ts). Defaults to "en" when omitted.
   */
  interviewLanguage?: string;
  /**
   * Task 05 (M-B21): the target role's description, when the caller has
   * one. Its content words join the ranking tokens, so a description
   * mentioning "deployments", "mentoring", or "clients" steers the
   * technical/behavioral picks the way Gemini's full-context prompt
   * does. Optional — the ranker still personalizes from
   * requiredSkills/cvSkills/jobTitle when it is absent.
   */
  jobDescription?: string;
  /**
   * Task 05 (M-B21): condensed CV profile (NOT raw CV text — the same
   * "skills matrix" idea Gemini mode receives). Education entries boost
   * the background intro and fast-learning questions for early-career
   * candidates; experienceYears boosts leadership/mentoring questions
   * for senior candidates. Optional.
   */
  cvProfile?: {
    education?: string[];
    experienceYears?: number | null;
  };
  /**
   * Batch F: the user's communication profile. Only tone and reply
   * length shape question phrasing (see buildQuestionStyleLine); the
   * default profile adds nothing. Optional — the template provider
   * ignores it.
   */
  communicationProfile?: CommunicationProfile;
}

export interface QuestionProvider {
  generateQuestions(
    input: QuestionGenerationInput
  ): Promise<GeneratedQuestion[]>;

  // --- Optional extended capabilities (see ExtendedAICapabilities below). ---
  healthCheck?: () => Promise<HealthCheckResult>;
  analyzeCV?: (input: AnalyzeCVInput) => Promise<AnalyzeCVResult>;
  buildCVSection?: (
    input: BuildCVSectionInput
  ) => Promise<BuildCVSectionResult>;
  generateSkillPlan?: (
    input: GenerateSkillPlanInput
  ) => Promise<GenerateSkillPlanResult>;
}

export interface EvaluationInput {
  question: string;
  category: QuestionCategory;
  answerText: string;
  rubricHints: string[];
  /**
   * Phase D: feedbackLanguage selects the feedback sentence templates
   * (falls back to "en" with a logged note when templates are missing —
   * never silently). evaluationLanguage selects the rubric keyword list
   * used for relevance scoring. Both default to "en".
   */
  feedbackLanguage?: string;
  evaluationLanguage?: string;
}

/** Rubric dimensions — every score is an integer 1–5. */
export interface DimensionScores {
  relevance: number;
  depth: number;
  clarity: number;
  structure: number;
}

export interface EvaluationResult {
  /** Phase 3: the persisted scores shape — four 1–5 dimensions plus the
   * optional rubric payload (semanticScore / rubric / isAiGenerated). */
  scores: EvaluationScores;
  /** Mean of the four dimensions, rounded to 2 decimals. */
  overallScore: number;
  feedbackText: string;
  strengths: string[];
  improvements: string[];
  /**
   * Phase 3: rubric payload when the evaluation came from the Gemini merged
   * call (or the clearly-labelled template fallback — see
   * server/ai/evaluationService.ts). Absent on pre-rubric rows.
   */
  rubric?: RubricEvaluation;
  /** Phase 3 turn decision (Gemini path only). */
  shouldCompleteSession?: boolean;
  /** Phase 3 follow-up question ("" when completing; absent on template path). */
  adaptiveFollowUpQuestion?: string;
}

export interface AnswerEvaluator {
  evaluate(input: EvaluationInput): Promise<EvaluationResult>;
  /**
   * Phase 3: ONE merged Gemini call returning the rubric AND the turn
   * decision. Optional — the template provider does not implement it (the
   * evaluation service falls back to the heuristic evaluator instead).
   */
  evaluateTurn?(input: TurnEvaluationInput): Promise<TurnRubric>;
}

// ---------------------------------------------------------------------------
// Phase 3 — rubric-based semantic evaluation + adaptive turn decision.
// One Gemini call per turn returns the rubric AND the next-turn decision.
// ---------------------------------------------------------------------------

/** One condensed turn of interview history (token-efficient context). */
export interface TurnMessage {
  role: "interviewer" | "candidate";
  content: string;
}

/**
 * Full context for the merged rubric + turn-decision call.
 * Everything the model needs, nothing it does not: the current question and
 * answer, a condensed CV Skills Matrix (never raw CV text), the last few
 * turns, and aggregated session metrics. History is capped upstream so a
 * long session cannot blow up the prompt.
 */
export interface TurnEvaluationInput {
  question: string;
  category: QuestionCategory;
  answerText: string;
  rubricHints: string[];
  /** Target role, e.g. "Frontend Developer at Acme". "" when unknown. */
  jobRole: string;
  /** Candidate display name from the authenticated user profile. */
  candidateName?: string;
  /** Condensed CV Skills Matrix (derived from the parsed CV; "" when no CV). */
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
   * Batch F: the user's communication profile. Shapes the tone and
   * length of the feedback fields via turnSystemInstruction. Optional;
   * the default profile adds nothing.
   */
  communicationProfile?: CommunicationProfile;
  /**
   * Batch F: derived memory context (explicit items + recent practice
   * recap), pre-built by profileStore. Included as a delimited
   * untrusted block in the evaluation prompt. Optional.
   */
  memoryContext?: string;
}

/**
 * Merged single-call result: the six-field rubric PLUS the turn decision.
 * The responseSchema enforces all eight fields as required.
 */
export interface TurnRubric extends RubricEvaluation {
  /** True when the thread is exhausted or requirements are fulfilled. */
  shouldCompleteSession: boolean;
  /** Contextual follow-up question; "" when completing the session. */
  adaptiveFollowUpQuestion: string;
}

// ---------------------------------------------------------------------------
// Extended (optional) provider capabilities — future ops surface.
// ---------------------------------------------------------------------------
// A real LLM provider (Gemini) implements these; the template provider
// implements them by throwing AINotSupportedError rather than faking
// output. They are optional so existing QuestionProvider implementations
// keep working. `QuestionProvider` stays the core interview path.

/** Result of a provider liveness probe. */
export interface HealthCheckResult {
  ok: boolean;
  model: string;
  latencyMs: number;
}

export interface AnalyzeCVInput {
  /** Raw extracted CV text (untrusted — never treated as instructions). */
  cvText: string;
  targetRole?: string;
  language?: string;
}

export interface AnalyzeCVResult {
  summary: string;
  strengths: string[];
  improvements: string[];
  missingKeywords: string[];
}

export interface BuildCVSectionInput {
  /** e.g. "summary" | "experience" | "projects" | "skills". */
  section: string;
  /** The user's own bullet points / facts — the model must not invent more. */
  userBullets: string[];
  targetRole?: string;
  language?: string;
}

export interface BuildCVSectionResult {
  heading: string;
  lines: string[];
}

export interface GenerateSkillPlanInput {
  targetRole: string;
  currentSkills: string[];
  weeks?: number;
  language?: string;
}

export interface SkillPlanWeek {
  week: number;
  focus: string;
  actions: string[];
}

export interface GenerateSkillPlanResult {
  priorities: { skill: string; level: "beginner" | "intermediate" | "advanced"; why: string }[];
  weeklyPlan: SkillPlanWeek[];
}

/** Optional extended capabilities, implemented by real LLM providers. */
export interface ExtendedAICapabilities {
  healthCheck(): Promise<HealthCheckResult>;
  analyzeCV(input: AnalyzeCVInput): Promise<AnalyzeCVResult>;
  buildCVSection(input: BuildCVSectionInput): Promise<BuildCVSectionResult>;
  generateSkillPlan(
    input: GenerateSkillPlanInput
  ): Promise<GenerateSkillPlanResult>;
}
