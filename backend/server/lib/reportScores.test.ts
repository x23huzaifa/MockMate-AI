/**
 * Tests for honest score presentation (Task 08, N-1).
 *
 * Only genuine Gemini evaluations carry a semantic score. Template rows
 * never do — including legacy rows stored before Task 08 that still
 * carry a 5 in the database (the stored value is not rewritten; it is
 * simply never presented again).
 */
import { describe, expect, it } from "vitest";
import {
  aiSemanticMean,
  publicRubric,
  publicSemanticScore,
} from "./reportScores.js";

const AI_RUBRIC = {
  semanticScore: 8,
  technicalAccuracy: "Solid.",
  missingConcepts: ["caching"],
  communicationFeedback: "Clear.",
  improvementSuggestions: "Add an example.",
  suggestedAnswer: "A stronger answer.",
};

const TEMPLATE_RUBRIC = {
  ...AI_RUBRIC,
  semanticScore: 5,
  technicalAccuracy: "Evaluated by the built-in practice engine (demo mode).",
};

describe("publicSemanticScore", () => {
  it("returns the real score for genuine AI rows", () => {
    expect(publicSemanticScore(true, 8)).toBe(8);
  });

  it("returns null for template rows, even when a 5 is stored", () => {
    expect(publicSemanticScore(false, 5)).toBeNull();
    expect(publicSemanticScore(false, 8)).toBeNull();
  });

  it("returns null when an AI row has no score", () => {
    expect(publicSemanticScore(true, null)).toBeNull();
    expect(publicSemanticScore(true, undefined)).toBeNull();
  });
});

describe("publicRubric", () => {
  it("keeps the full rubric for genuine AI rows", () => {
    expect(publicRubric(true, AI_RUBRIC)).toEqual(AI_RUBRIC);
  });

  it("keeps template feedback text but nulls the semantic score", () => {
    const out = publicRubric(false, TEMPLATE_RUBRIC);
    expect(out?.semanticScore).toBeNull();
    expect(out?.technicalAccuracy).toBe(TEMPLATE_RUBRIC.technicalAccuracy);
    expect(out?.missingConcepts).toEqual(["caching"]);
  });

  it("returns null for a missing rubric", () => {
    expect(publicRubric(true, null)).toBeNull();
    expect(publicRubric(false, undefined)).toBeNull();
  });
});

describe("aiSemanticMean", () => {
  it("averages only genuine AI scores", () => {
    expect(
      aiSemanticMean([
        { isAiGenerated: true, semanticScore: 8 },
        { isAiGenerated: true, semanticScore: 6 },
        { isAiGenerated: false, semanticScore: 5 },
      ])
    ).toBe(7);
  });

  it("returns null for a template-only report", () => {
    expect(
      aiSemanticMean([
        { isAiGenerated: false, semanticScore: 5 },
        { isAiGenerated: false, semanticScore: null },
      ])
    ).toBeNull();
  });

  it("skips missing scores instead of counting them as 0 or 5", () => {
    expect(
      aiSemanticMean([
        { isAiGenerated: true, semanticScore: 8 },
        { isAiGenerated: true, semanticScore: null },
        { isAiGenerated: true, semanticScore: undefined },
      ])
    ).toBe(8);
    expect(aiSemanticMean([])).toBeNull();
  });

  it("rounds to two decimals", () => {
    expect(
      aiSemanticMean([
        { isAiGenerated: true, semanticScore: 8 },
        { isAiGenerated: true, semanticScore: 7 },
        { isAiGenerated: true, semanticScore: 8 },
      ])
    ).toBe(7.67);
  });
});
