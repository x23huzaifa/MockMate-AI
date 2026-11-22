import { describe, expect, it } from "vitest";
import {
  buildClosing,
  buildGreeting,
  buildInterviewerReply,
} from "./conversation.js";

describe("buildGreeting", () => {
  it("names the candidate and the role and asks if they are ready", () => {
    const g = buildGreeting({
      candidateName: "Huzaifa",
      jobRole: "Frontend Developer at Acme",
      provider: "gemini",
    });
    expect(g.text).toContain("Huzaifa");
    expect(g.text).toContain("Frontend Developer at Acme");
    expect(g.text).toMatch(/ready to begin\?/i);
    expect(g.provider).toBe("gemini");
    // Task 09 — confident tone: encourages confident speaking, no filler.
    expect(g.text).toContain("Speak confidently");
    expect(g.text).not.toMatch(/\b(um|uh|maybe|just|sort of|kind of)\b/i);
  });

  it("works with no name and no role", () => {
    const g = buildGreeting({});
    expect(g.text).toContain("Hi there");
    expect(g.text).toMatch(/ready to begin\?/i);
    expect(g.provider).toBe("template");
  });
});

describe("buildInterviewerReply", () => {
  it("labels a Gemini reply as gemini and uses the rubric hook", () => {
    const r = buildInterviewerReply({
      isAiGenerated: true,
      overallScore: 4.5,
      rubric: {
        communicationFeedback: "Clear and structured.",
        improvementSuggestions: "Give a concrete example from your last project.",
        missingConcepts: ["STAR examples"],
        suggestedAnswer: "",
      },
    });
    expect(r.provider).toBe("gemini");
    expect(r.isAiGenerated).toBe(true);
    expect(r.text).toContain("STAR examples");
    // Never a score in the reply text.
    expect(r.text).not.toMatch(/\d(\.\d+)?\s*\/\s*(5|10)/);
    expect(r.text).not.toContain("semantic");
  });

  it("labels a template reply as template and never mentions a semantic score", () => {
    const r = buildInterviewerReply({
      isAiGenerated: false,
      overallScore: 1.25,
      feedbackText: "Add more detail and structure.",
      improvements: ["Use examples from real work."],
    });
    expect(r.provider).toBe("template");
    expect(r.isAiGenerated).toBe(false);
    expect(r.text).not.toContain("semantic");
    expect(r.text).not.toMatch(/\d(\.\d+)?\s*\/\s*5/);
    expect(r.text).toContain("real work");
  });

  it("uses the improvement suggestion when nothing is missing", () => {
    const r = buildInterviewerReply({
      isAiGenerated: true,
      overallScore: 3,
      rubric: {
        improvementSuggestions: "Slow down and structure the answer first.",
        missingConcepts: [],
      },
    });
    expect(r.text).toContain("Slow down");
  });

  it("ends with the adaptive follow-up line when a follow-up comes next", () => {
    const r = buildInterviewerReply({
      isAiGenerated: true,
      overallScore: 4,
      rubric: { missingConcepts: [] },
      adaptiveFollowUp: true,
    });
    expect(r.text).toContain("dig a little deeper");
  });

  it("never uses filler words and encourages confidence after a weak answer", () => {
    const r = buildInterviewerReply({
      isAiGenerated: false,
      overallScore: 1.25,
      feedbackText: "Add more detail and structure.",
      improvements: ["Use examples from real work."],
    });
    expect(r.text).not.toMatch(/\b(um|uh|maybe|just|sort of|kind of)\b/i);
    expect(r.text).toMatch(/speak with confidence/i);
  });

  it("returns the closing line when the interview completed", () => {
    const r = buildInterviewerReply({
      isAiGenerated: true,
      overallScore: 4,
      rubric: { missingConcepts: [] },
      completed: true,
    });
    expect(r.text).toMatch(/end of our interview/i);
  });

  it("handles empty evaluation content without crashing", () => {
    const r = buildInterviewerReply({
      isAiGenerated: false,
      overallScore: null,
      rubric: null,
      feedbackText: null,
      improvements: [],
    });
    expect(r.text.length).toBeGreaterThan(0);
    expect(r.provider).toBe("template");
  });

  it("does not leak a low heuristic score as a judgment", () => {
    const r = buildInterviewerReply({
      isAiGenerated: false,
      overallScore: 1.25,
      feedbackText: "Keep going.",
    });
    expect(r.text).not.toContain("1.25");
  });
});

describe("buildClosing", () => {
  it("thanks the candidate by name", () => {
    expect(buildClosing({ candidateName: "Huzaifa" })).toContain("Huzaifa");
    expect(buildClosing({})).toMatch(/end of our interview/i);
    expect(buildClosing({})).toMatch(/spoke with confidence/i);
  });
});
