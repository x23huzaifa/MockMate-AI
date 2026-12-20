/**
 * Practice / History / Resume pages (2026-12-20): MockMate's own
 * practice types (Sara's modes, CV interview, role + English practice),
 * job-ad interview, history filters, resume upload/build/collection.
 * No Cover letters, Trivia, minutes-left or LinkedIn import anywhere.
 */
import { describe, expect, it } from "vitest";
import practiceSource from "./Practice.tsx?raw";
import historySource from "./History.tsx?raw";
import resumeSource from "./Resume.tsx?raw";
import appSource from "../App.tsx?raw";
import headerSource from "../components/SiteHeader.tsx?raw";
import { PRACTICE_GROUPS, practicePathUrl } from "../lib/practicePaths";

describe("practice page", () => {
  it("has a job-ad box and a Built from job ads tab with real saved jobs", () => {
    expect(practiceSource).toContain("Build from a job ad");
    expect(practiceSource).toContain("Built from job ads");
    expect(practiceSource).toContain("/api/v1/job-profiles");
    expect(practiceSource).toContain("No job interviews yet");
  });

  it("practice types are MockMate's own, from Sara's modes and CV interview", () => {
    const titles = PRACTICE_GROUPS.flatMap((g) => g.paths.map((p) => p.title));
    expect(titles).toContain("Sara Coach Interview");
    expect(titles).toContain("Real Interview + English Check");
    expect(titles).toContain("Learn to Speak with Sara");
    expect(titles).toContain("Friend Chat / English Practice");
    expect(titles).toContain("CV Questions Practice");
    // Not the reference site's path names.
    expect(titles.join(" ")).not.toContain("two-minute pitch");
    expect(titles.join(" ")).not.toContain("Screening interview practice");
    expect(titles.join(" ")).not.toContain("hiring manager");
  });

  it("every card opens the live interview with mode and focus", () => {
    for (const group of PRACTICE_GROUPS) {
      for (const path of group.paths) {
        const url = practicePathUrl(path, "english");
        expect(url.startsWith("/live-interview?")).toBe(true);
        expect(url).toContain(`mode=${path.mode}`);
        expect(url).toContain("focus=");
      }
    }
    expect(practicePathUrl(PRACTICE_GROUPS[0].paths[0], "roman-urdu")).toContain(
      "Roman+Urdu"
    );
  });
});

describe("history page", () => {
  it("has All / Completed / Unfinished filters over real sessions", () => {
    expect(historySource).toContain('"All"');
    expect(historySource).toContain('"Completed"');
    expect(historySource).toContain('"Unfinished"');
    expect(historySource).toContain("/api/v1/profile");
    expect(historySource).toContain("No sessions yet");
  });
});

describe("resume page", () => {
  it("upload or build, then one Your resumes collection", () => {
    expect(resumeSource).toContain("Upload your resume");
    expect(resumeSource).toContain("Build a new resume");
    expect(resumeSource).toContain("Your resumes");
    expect(resumeSource).toContain("/cv-builder?new=1");
    expect(resumeSource).not.toContain("Import from LinkedIn</");
    expect(resumeSource).not.toContain("linkedin.com");
  });
});

describe("routes and menu", () => {
  it("practice, history and resume are real protected routes", () => {
    expect(appSource).toContain('path="/practice"');
    expect(appSource).toContain('path="/history"');
    expect(appSource).toContain('path="/resume"');
    expect(headerSource).toContain('to="/practice"');
    expect(headerSource).toContain('to="/history"');
    expect(headerSource).toContain('to="/resume"');
    expect(headerSource).not.toContain("minutes left");
    expect(headerSource).not.toContain("Cover letters");
    expect(headerSource).not.toContain("Trivia");
  });
});
