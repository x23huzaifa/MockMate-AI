/**
 * Pure-helper tests for the profile dashboard API (routes/profile.ts):
 * profile-details validation and the saved-job match percentage.
 * The aggregation itself reads real rows only (no sample data).
 */
import { describe, expect, it } from "vitest";
import { jobMatchPercent, validateProfileInput } from "./profile.js";

describe("validateProfileInput", () => {
  it("accepts a full profile and trims/dedupes skills", () => {
    const r = validateProfileInput({
      firstName: " Huzaifa ",
      lastName: "Muhammad",
      city: "Bahawalpur",
      targetRole: "Frontend Developer",
      skills: ["React", " react ", "TypeScript"],
      githubUrl: "https://github.com/x23huzaifa",
      notificationsEnabled: false,
    });
    expect(r).toEqual({
      value: {
        firstName: "Huzaifa",
        lastName: "Muhammad",
        city: "Bahawalpur",
        targetRole: "Frontend Developer",
        skills: ["React", "TypeScript"],
        githubUrl: "https://github.com/x23huzaifa",
        notificationsEnabled: false,
      },
    });
  });

  it("turns blank optional fields into null (clearing them)", () => {
    expect(validateProfileInput({ phone: "  ", portfolioUrl: "" })).toEqual({
      value: { phone: null, portfolioUrl: null },
    });
  });

  it("accepts country, industry and mentor preference (My Profile)", () => {
    expect(
      validateProfileInput({
        country: "Pakistan",
        industry: "Software",
        mentorMode: "teach",
        mentorLanguage: "roman-urdu",
      })
    ).toEqual({
      value: {
        country: "Pakistan",
        industry: "Software",
        mentorMode: "teach",
        mentorLanguage: "roman-urdu",
      },
    });
    expect(validateProfileInput({ mentorMode: "billing" })).toEqual({
      error: "Mentor mode must be coach, real, teach or friend.",
    });
    expect(validateProfileInput({ mentorLanguage: "french" })).toEqual({
      error: "Mentor language must be english, roman-urdu or mix.",
    });
  });

  it("rejects empty first name, bad links and empty updates", () => {
    expect(validateProfileInput({ firstName: " " })).toEqual({
      error: "First name is required.",
    });
    expect(validateProfileInput({ linkedinUrl: "not a link" })).toEqual({
      error: "LinkedIn link must be a valid http(s) link.",
    });
    expect(validateProfileInput({})).toEqual({ error: "Nothing to update." });
    expect(validateProfileInput(null)).toEqual({ error: "Invalid request body." });
  });
});

describe("jobMatchPercent", () => {
  it("is null without required skills and honest otherwise", () => {
    expect(jobMatchPercent([], ["React"])).toBeNull();
    expect(jobMatchPercent(["React", "Node.js"], ["react"])).toBe(50);
    expect(jobMatchPercent(["React"], ["React", "SQL"])).toBe(100);
    expect(jobMatchPercent(["React"], [])).toBe(0);
  });
});
