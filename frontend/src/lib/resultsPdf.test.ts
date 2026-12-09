/**
 * Tests for the results PDF (client/src/lib/resultsPdf.ts): it builds in
 * node, contains the result's own text, skips empty sections and never
 * prints Urdu letters that Helvetica cannot show.
 */
import { describe, expect, it } from "vitest";
import { buildResultsPdf, pdfSafe, readinessOf, resultsPdfFilename } from "./resultsPdf";
import type { FinishResult } from "./liveInterviewApi";

function fullResult(): FinishResult {
  return {
    targetRole: "Frontend Developer",
    jobs: [{ title: "Junior React Developer", reason: "Matches your React projects", haveSkills: ["React"], learnSkills: ["Testing"], matchPercent: 72 }],
    skillGap: [
      { skill: "React", status: "on-cv" },
      { skill: "TypeScript", status: "shown-in-interview" },
      { skill: "Testing", status: "missing", tip: "Write tests with Vitest" },
    ],
    provider: "gemini",
    disclaimer: "AI practice feedback, not a hiring decision.",
    speech: { answerCount: 2, wordCount: 120, fillerCount: 3, fillerPer100Words: 2.5 },
    answerFeedback: [
      { n: 1, question: "Tell me about MockMate", answer: "I built it with React", words: 5, fillers: 0, starScore: 2, starMissing: ["result"], good: "Clear start", improve: "Say the result", betterLine: "I built MockMate and 20 classmates used it", source: "gemini" },
    ],
    englishCheck: { items: [{ kind: "Tense", said: "I have build it", better: "I built it", why: "Past simple" }], source: "gemini", checkedAnswers: 2, skippedUrdu: 0 },
  };
}

function textOf(r: FinishResult, name?: string): string {
  return buildResultsPdf(r, { candidateName: name, date: new Date("2026-11-29T12:00:00Z") }).output();
}

describe("buildResultsPdf", () => {
  it("builds a PDF with every section's real text", () => {
    const t = textOf(fullResult(), "Huzaifa");
    expect(t.startsWith("%PDF-")).toBe(true);
    for (const s of [
      "Interview results",
      "Huzaifa",
      "Frontend Developer",
      "2026-11-29",
      "Readiness: 67%",
      "How you spoke",
      "Feedback on each answer",
      "Tell me about MockMate",
      "Better line: I built MockMate",
      "English check",
      "I have build it",
      "Skill gap",
      "Testing: To learn",
      "Job ideas",
      "Junior React Developer - 72% match",
      "not a hiring decision",
    ]) {
      expect(t).toContain(s);
    }
  });

  it("skips empty sections", () => {
    const r: FinishResult = { targetRole: "", jobs: [], skillGap: [], provider: "template", disclaimer: "" };
    const t = textOf(r);
    expect(t).toContain("Interview results");
    for (const s of ["Summary", "How you spoke", "Feedback on each answer", "English check", "Skill gap", "Job ideas", "Role:"]) {
      expect(t).not.toContain(s);
    }
  });

  it("adds pages for long results", () => {
    const r = fullResult();
    r.answerFeedback = Array.from({ length: 30 }, (_, i) => ({ ...r.answerFeedback![0], n: i + 1 }));
    expect(buildResultsPdf(r).getNumberOfPages()).toBeGreaterThan(1);
  });
});

describe("helpers", () => {
  it("pdfSafe replaces Urdu runs and fancy punctuation", () => {
    expect(pdfSafe("Mera naam — “Ali” میرا نام ہے ok")).toBe('Mera naam - "Ali" [Urdu text] ok');
  });
  it("readinessOf matches the server formula", () => {
    expect(readinessOf(fullResult())).toEqual({ percent: 67, have: 2, total: 3 });
    expect(readinessOf({ ...fullResult(), skillGap: [] })).toBeNull();
  });
  it("filename has the date", () => {
    expect(resultsPdfFilename(new Date("2026-11-29T12:00:00Z"))).toBe("mockmate-results-2026-11-29.pdf");
  });
});
