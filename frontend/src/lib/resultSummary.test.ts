import { describe, expect, it } from "vitest";
import { focusSuggestion, formatDuration, practiceNext } from "./resultSummary";
import type { FinishResult } from "./liveInterviewApi";

const base: FinishResult = {
  targetRole: "Frontend Developer",
  mode: "coach",
  jobs: [],
  skillGap: [
    { skill: "React", status: "on-cv" },
    { skill: "TypeScript", status: "missing", tip: "Build one small typed project." },
    { skill: "Testing", status: "missing" },
  ],
  provider: "template",
  disclaimer: "d",
  answerFeedback: [
    {
      n: 1,
      question: "Tell me about a project?",
      answer: "I made an app.",
      words: 5,
      fillers: 0,
      starScore: 1,
      starMissing: ["Result"],
      good: "Clear start.",
      improve: "Add the result of your work.",
      source: "template",
    },
  ],
};

describe("formatDuration", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatDuration(45)).toBe("45 sec");
    expect(formatDuration(750)).toBe("12 min 30 sec");
    expect(formatDuration(3900)).toBe("1 hr 5 min");
    expect(formatDuration(0)).toBeNull();
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(undefined)).toBeNull();
  });
});

describe("focusSuggestion + practiceNext", () => {
  it("focuses on the first missing CV skill with its tip", () => {
    expect(focusSuggestion(base)).toContain("TypeScript");
    expect(focusSuggestion(base)).toContain("Build one small typed project.");
  });
  it("practice steps come from missing skills and STAR gaps", () => {
    const steps = practiceNext(base);
    expect(steps[0]).toContain("TypeScript");
    expect(steps.some((s) => s.includes("STAR") && s.includes("Result"))).toBe(true);
  });
  it("english mode uses weak areas and plan", () => {
    const r: FinishResult = {
      ...base,
      mode: "teach",
      skillGap: [],
      answerFeedback: [],
      englishGuidance: { weakAreas: ["Past tense"], plan: ["Speak 10 minutes daily."] },
    };
    expect(focusSuggestion(r)).toContain("Past tense");
    expect(practiceNext(r)).toContain("Speak 10 minutes daily.");
  });
  it("never returns empty practice steps", () => {
    const r: FinishResult = { ...base, skillGap: [], answerFeedback: [] };
    expect(practiceNext(r).length).toBeGreaterThan(0);
    expect(focusSuggestion(r).length).toBeGreaterThan(0);
  });
});
