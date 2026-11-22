/**
 * Task 08 (N-1): honest presentation of evaluation scores.
 *
 * Only genuine Gemini evaluations (isAiGenerated: true) carry a semantic
 * score. Template evaluations make no semantic judgment, so their
 * semantic score is always null — never the old hardcoded neutral 5 —
 * and they are excluded from semantic averages. These pure helpers are
 * the single place that rule lives, so the report route, the evaluation
 * serializer, and the tests all agree.
 */
import type { RubricEvaluation } from "../../drizzle/schema.js";

/**
 * The semantic score to show for one evaluation, or null. A template
 * row never shows a number — including legacy rows stored before Task 08
 * that still carry a 5 in the database (the stored value is not rewritten;
 * it is simply never presented as a score again).
 */
export function publicSemanticScore(
  isAiGenerated: boolean,
  semanticScore: number | null | undefined
): number | null {
  if (!isAiGenerated) return null;
  return typeof semanticScore === "number" ? semanticScore : null;
}

/**
 * The rubric payload to show for one evaluation. For template rows the
 * rubric text (technical accuracy, communication feedback, suggestions)
 * is kept — it is genuine template feedback — but its semanticScore is
 * forced to null so no number leaks into the UI.
 */
export function publicRubric(
  isAiGenerated: boolean,
  rubric: RubricEvaluation | null | undefined
): RubricEvaluation | null {
  if (!rubric) return null;
  if (isAiGenerated) return rubric;
  return { ...rubric, semanticScore: null };
}

export interface SemanticScoreRow {
  isAiGenerated: boolean;
  semanticScore: number | null | undefined;
}

/**
 * Mean of the genuine AI semantic scores (1–10) only. Template rows are
 * excluded, and missing scores are skipped — never counted as 0 or 5.
 * Null when no genuine AI score exists (e.g. a template-only report).
 */
export function aiSemanticMean(items: SemanticScoreRow[]): number | null {
  const scores = items
    .filter((p) => p.isAiGenerated)
    .map((p) => p.semanticScore)
    .filter((s): s is number => typeof s === "number");
  if (scores.length === 0) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;
}
