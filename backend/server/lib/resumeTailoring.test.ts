import { describe, expect, it } from "vitest";
import { tailorResume, validateTailorInput } from "./resumeTailoring.js";

const JD =
  "We need a React developer with TypeScript and Node.js. React and TypeScript experience required. Knowledge of PostgreSQL is a plus.";

describe("tailorResume", () => {
  it("scores keyword overlap from the candidate's own CV skills", () => {
    const r = tailorResume({
      cvSkills: ["React", "TypeScript"],
      jobDescription: JD,
      targetRole: "Frontend Developer",
    });
    expect(r.targetRole).toBe("Frontend Developer");
    expect(r.matchScore).toBeGreaterThan(0);
    expect(r.matchScore).toBeLessThanOrEqual(100);
    expect(r.present.map((p) => p.keyword)).toContain("react");
    expect(r.missing.map((m) => m.keyword)).toContain("postgresql");
    expect(r.suggestedOrder[0]).toBe("React");
    expect(r.disclaimer).toContain("not a hiring score");
  });

  it("returns 0 with no JD keywords and no invented skills", () => {
    const r = tailorResume({ cvSkills: ["React"], jobDescription: "the and for" });
    expect(r.matchScore).toBe(0);
    expect(r.jdKeywords).toEqual([]);
    expect(r.suggestions).toEqual([]);
  });

  it("suggestions only mention missing keywords", () => {
    const r = tailorResume({ cvSkills: [], jobDescription: JD });
    expect(r.matchScore).toBe(0);
    expect(r.suggestions.length).toBeGreaterThan(0);
    expect(r.suggestions[0]).toContain("react");
  });
});

describe("validateTailorInput", () => {
  it("rejects a too-short job description", () => {
    expect(validateTailorInput({ cvSkills: [], jobDescription: "short" }).ok).toBe(false);
    expect(validateTailorInput(null).ok).toBe(false);
    const good = validateTailorInput({
      cvSkills: ["React", 42 as never],
      jobDescription: JD,
    });
    expect(good.ok).toBe(true);
    expect(good.value?.cvSkills).toEqual(["React"]);
  });
});
