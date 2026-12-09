/**
 * Tests for the CV AI-review route helpers (server/routes/cvs.ts,
 * Task 05 H-11).
 *
 * Pure functions only — no DB, no auth, no network. The live route
 * (ownership check, provider call) needs a real MySQL + Gemini key and
 * stays BLOCKED here.
 */
import { describe, expect, it } from "vitest";
import {
  CV_ANALYZE_RATE_KEY_PREFIX,
  CV_ANALYZE_RATE_LIMIT_MAX_HITS,
  analyzeUnconfiguredBody,
  buildCvAnalysisText,
  cvAnalyzeLimiter,
  effectiveCvFields,
} from "./cvs.js";

describe("effectiveCvFields", () => {
  it("prefers user corrections over parsed output (corrected wins)", () => {
    const row = {
      parsedJson: {
        name: "Parsed Name",
        email: "parsed@example.com",
        phone: null,
        skills: ["React"],
        education: ["Old School"],
        experienceYears: 1,
        confidence: "low" as const,
      },
      userCorrectedJson: {
        name: "Real Name",
        email: "real@example.com",
        phone: "+92 300 1111111",
        skills: ["React", "Python"],
        education: ["IUB"],
        experienceYears: 3,
      },
    };
    expect(effectiveCvFields(row)).toEqual(row.userCorrectedJson);
  });

  it("falls back to parsed output, without the confidence label", () => {
    const row = {
      parsedJson: {
        name: "Parsed Name",
        email: null,
        phone: null,
        skills: [],
        education: [],
        experienceYears: null,
        confidence: "medium" as const,
      },
      userCorrectedJson: null,
    };
    const fields = effectiveCvFields(row);
    expect(fields).not.toBeNull();
    expect(fields).not.toHaveProperty("confidence");
    expect(fields?.name).toBe("Parsed Name");
  });

  it("returns null when the CV has no extracted details at all", () => {
    expect(
      effectiveCvFields({ parsedJson: null, userCorrectedJson: null })
    ).toBeNull();
  });
});

describe("buildCvAnalysisText", () => {
  it("renders the facts as plain labeled lines", () => {
    const text = buildCvAnalysisText({
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: null,
      skills: ["React", "Python"],
      education: ["IUB — BS CS"],
      experienceYears: 3,
    });
    expect(text).toContain("Name: Ada Lovelace");
    expect(text).toContain("Email: ada@example.com");
    expect(text).not.toContain("Phone:");
    expect(text).toContain("Skills: React, Python");
    expect(text).toContain("Education: IUB — BS CS");
    expect(text).toContain("Years of experience: 3");
  });

  it("is empty when there is nothing to say", () => {
    expect(
      buildCvAnalysisText({
        name: null,
        email: null,
        phone: null,
        skills: [],
        education: [],
        experienceYears: null,
      })
    ).toBe("");
  });
});

describe("cvAnalyzeLimiter (10/hr per user)", () => {
  it("allows 10 hits then limits the 11th, per user key", () => {
    const key = `${CV_ANALYZE_RATE_KEY_PREFIX}:limiter-test-user`;
    cvAnalyzeLimiter.reset();
    for (let i = 0; i < CV_ANALYZE_RATE_LIMIT_MAX_HITS; i++) {
      expect(cvAnalyzeLimiter.isLimited(key)).toBe(false);
      cvAnalyzeLimiter.record(key);
    }
    expect(cvAnalyzeLimiter.isLimited(key)).toBe(true);
    expect(cvAnalyzeLimiter.retryAfterSeconds(key)).toBeGreaterThan(0);
    // Another user is unaffected.
    expect(
      cvAnalyzeLimiter.isLimited(
        `${CV_ANALYZE_RATE_KEY_PREFIX}:limiter-test-other-user`
      )
    ).toBe(false);
    cvAnalyzeLimiter.reset();
  });
});

describe("analyzeUnconfiguredBody", () => {
  it("is honest about needing a provider", () => {
    const b = analyzeUnconfiguredBody();
    expect(b.error).toMatch(/AI CV review/i);
    expect(b.hint).toContain("GEMINI_API_KEY");
  });
});
