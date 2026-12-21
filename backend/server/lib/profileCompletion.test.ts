import { describe, expect, it } from "vitest";
import {
  candidateGoalLine,
  isCurrentStatus,
  isExperienceLevel,
  profileCompletion,
} from "./profileCompletion.js";

const full = {
  country: "Pakistan",
  city: "Bahawalpur",
  education: "BS Computer Science",
  currentStatus: "student",
  currentPost: "",
  experienceLevel: "internship",
  industry: "Software",
  skills: ["React"],
};

describe("profileCompletion", () => {
  it("is complete when every required field is filled", () => {
    expect(profileCompletion(full)).toEqual({ complete: true, missing: [] });
  });

  it("lists missing required fields; optional fields never block", () => {
    const r = profileCompletion({ country: "Pakistan" });
    expect(r.complete).toBe(false);
    expect(r.missing).toContain("City");
    expect(r.missing).toContain("Current status / role");
    expect(r.missing).toContain("Experience level");
    expect(r.missing).toContain("Skills");
    expect(r.missing.join(" ")).not.toMatch(/phone|linkedin|github|portfolio|job title/i);
  });

  it("requires the post only when employed", () => {
    expect(profileCompletion({ ...full, currentStatus: "employed" }).missing).toContain(
      "Current post"
    );
    expect(
      profileCompletion({ ...full, currentStatus: "employed", currentPost: "Developer" }).complete
    ).toBe(true);
  });

  it("dropdown values are validated", () => {
    expect(isCurrentStatus("student")).toBe(true);
    expect(isCurrentStatus("boss")).toBe(false);
    expect(isExperienceLevel("remote-job")).toBe(true);
    expect(isExperienceLevel("10 years")).toBe(false);
  });

  it("goal line uses only saved fields", () => {
    expect(candidateGoalLine(null)).toBe("");
    expect(candidateGoalLine({})).toBe("");
    const line = candidateGoalLine({ ...full, targetRole: "Frontend Developer" });
    expect(line).toContain("student");
    expect(line).toContain("Software");
    expect(line).toContain("Frontend Developer");
  });
});
