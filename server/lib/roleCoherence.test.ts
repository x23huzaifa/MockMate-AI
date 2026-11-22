/**
 * Role / CV coherence — Task 10, issue #1.
 *
 * A non-technical role (e.g. Customer Support Executive) paired with a
 * plainly programming CV (two or more technical skills such as
 * javascript + python) is a mismatch: the greeting would name one job
 * while the questions ask about another. One technical skill is not
 * enough to block — a support candidate may know a little SQL — but
 * two is a real signal that the wrong job was picked.
 */
import { describe, expect, it } from "vitest";
import {
  checkRoleCvCoherence,
  countTechSkills,
  isNonTechnicalRole,
} from "./roleCoherence.js";

describe("isNonTechnicalRole", () => {
  it("recognises support / sales / teaching roles", () => {
    expect(isNonTechnicalRole("Customer Support Executive")).toBe(true);
    expect(isNonTechnicalRole("Sales Executive")).toBe(true);
    expect(isNonTechnicalRole("Teacher")).toBe(true);
    expect(isNonTechnicalRole("Customer Support Executive (Night Shift)")).toBe(true);
  });

  it("does not flag developer roles", () => {
    expect(isNonTechnicalRole("Frontend Developer")).toBe(false);
    expect(isNonTechnicalRole("Full-Stack Developer")).toBe(false);
    expect(isNonTechnicalRole("Software Developer")).toBe(false);
    expect(isNonTechnicalRole("General")).toBe(false);
  });
});

describe("countTechSkills", () => {
  it("counts programming skills from a real CV skill list", () => {
    expect(
      countTechSkills([
        "javascript",
        "python",
        "c++",
        "html",
        "css",
        "github",
        "communication",
        "problem solving",
      ])
    ).toBeGreaterThanOrEqual(6);
  });

  it("does not count soft skills as technical", () => {
    expect(countTechSkills(["communication", "problem solving", "quick learner"])).toBe(0);
  });
});

describe("checkRoleCvCoherence", () => {
  it("blocks Customer Support + a programming CV (the reported bug)", () => {
    const out = checkRoleCvCoherence("Customer Support Executive", [
      "javascript",
      "python",
      "c++",
      "html",
      "css",
      "github",
      "communication",
    ]);
    expect(out.ok).toBe(false);
    expect(out.reason).toContain("Customer Support Executive");
    expect(out.reason).toContain("programming skills");
    expect(out.reason).toContain("javascript");
  });

  it("allows a developer role with the same CV", () => {
    expect(
      checkRoleCvCoherence("Frontend Developer", ["javascript", "python", "c++"])
    ).toEqual({ ok: true });
  });

  it("allows a non-technical role with at most one technical skill", () => {
    expect(
      checkRoleCvCoherence("Customer Support Executive", ["communication", "sql"])
    ).toEqual({ ok: true });
  });

  it("allows a non-technical role with no CV skills at all", () => {
    expect(checkRoleCvCoherence("Customer Support Executive", [])).toEqual({
      ok: true,
    });
  });
});
