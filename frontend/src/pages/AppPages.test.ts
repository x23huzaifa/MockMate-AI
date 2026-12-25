/**
 * Practice / History / Resume pages (2026-12-20): MockMate's own
 * practice types (Sara's modes, CV interview, role + English practice),
 * job-ad interview, history filters, resume upload/build/collection.
 * No Cover letters, Trivia, minutes-left or LinkedIn import anywhere.
 */
import { describe, expect, it } from "vitest";
import practiceSource from "./Practice.tsx?raw";
import setupSource from "./InterviewSetup.tsx?raw";
import historySource from "./History.tsx?raw";
import resumeSource from "./Resume.tsx?raw";
import appSource from "../App.tsx?raw";
import headerSource from "../components/SiteHeader.tsx?raw";
import { MAIN_MODES, PRACTICE_GROUPS, practicePathUrl } from "../lib/practicePaths";

describe("practice page", () => {
  it("has no job form on Practice; the form lives on the setup page", () => {
    expect(practiceSource).not.toContain("Paste the job ad");
    expect(practiceSource).not.toContain('htmlFor="setup-language"');
    expect(practiceSource).not.toContain("/api/v1/job-profiles");
    // 2026-12-25: no saved-jobs tab and no disclaimer box on the
    // setup page; jobs still save (Saved Jobs in My Profile) and the
    // guidance is the short description under the mode heading.
    expect(setupSource).not.toContain("Built from job ads");
    expect(setupSource).not.toContain("mm-setup-disclaimer");
    expect(setupSource).toContain("/api/v1/job-profiles");
    expect(setupSource).toContain("Sara replies in");
    expect(setupSource).toContain("Keep your internet connected");
    expect(setupSource).toContain("mm-setup-layout");
    expect(setupSource).toContain("mm-setup-about");
  });

  it("Sara's four main modes are the top cards; no Friendly Talk (2026-12-22)", () => {
    expect(MAIN_MODES.map((m) => m.title)).toEqual([
      "Coaching Mode",
      "Practise for a specific job",
      "Real Interview",
      "English Spoken and Communication",
    ]);
    expect(MAIN_MODES.map((m) => m.mode)).toEqual(["coach", "job", "real", "teach"]);
    expect(setupSource).toContain("Your English session — confirm before you start");
    expect(setupSource).toContain("english-level");
    expect(setupSource).toContain("english-topic");
    expect(practiceSource).toContain("MAIN_MODES");
    expect(practiceSource).toContain("Sara's main modes");
  });

  it("practice types are MockMate's own, from Sara's modes and CV interview", () => {
    const titles = PRACTICE_GROUPS.flatMap((g) => g.paths.map((p) => p.title));
    // Main modes moved to the top cards; below sections stay.
    expect(titles).not.toContain("Sara Coach Interview");
    expect(titles).toContain("CV Questions Practice");
    expect(titles).toContain("Introduction Practice");
    expect(PRACTICE_GROUPS.map((g) => g.title)).toEqual([
      "MockMate practice types",
      "Job role practice",
      "Extra drills",
    ]);
    // Not the reference site's path names.
    expect(titles.join(" ")).not.toContain("two-minute pitch");
    expect(titles.join(" ")).not.toContain("Screening interview practice");
    expect(titles.join(" ")).not.toContain("hiring manager");
  });

  it("every card opens the setup page with mode, title and focus", () => {
    for (const path of [...MAIN_MODES, ...PRACTICE_GROUPS.flatMap((g) => g.paths)]) {
      const url = practicePathUrl(path);
      expect(url.startsWith("/interview-setup?")).toBe(true);
      expect(url).toContain(`mode=${path.mode}`);
      expect(url).toContain("title=");
      expect(url).toContain("focus=");
    }
    // Setup page then starts the live interview.
    expect(setupSource).toContain("/live-interview?");
    // Job role practice (2026-12-25): role skills auto-fill the form,
    // user chooses coaching vs real interview on the setup page.
    const frontend = PRACTICE_GROUPS[1].paths[0];
    expect(frontend.skills).toContain("React");
    expect(practicePathUrl(frontend)).toContain("rolePractice=1");
    expect(practicePathUrl(frontend)).toContain("skills=");
    expect(setupSource).toContain("How do you want to practise this job role?");
    expect(setupSource).toContain("Coaching for this job");
    // Extra drills are all Coaching Mode.
    expect(PRACTICE_GROUPS[2].paths.every((p) => p.mode === "coach")).toBe(true);
    expect(PRACTICE_GROUPS[2].paths.map((p) => p.title)).toContain("Project Explain Practice");
    expect(PRACTICE_GROUPS[2].paths.map((p) => p.title)).toContain("Skills Questions Practice");
    // Recent sessions on Practice, only when real sessions exist,
    // restarting without filling the form again.
    expect(practiceSource).toContain("Recent sessions");
    expect(practiceSource).toContain("recentSessions.length > 0");
    expect(practiceSource).toContain("Start again");
    expect(setupSource).toContain("mm-restart-setup");
  });

  it("coaching + real interview have their own form and confirmation card (2026-12-21)", () => {
    // Coaching form: profile skills + extra, target job, CV pick/upload.
    expect(setupSource).toContain("Your skills (from your profile)");
    expect(setupSource).toContain("Add extra skills for this session");
    expect(setupSource).toContain("Upload CV from your laptop");
    expect(setupSource).toContain("Your resumes");
    // Real interview form: stricter, exact job-description label.
    expect(setupSource).toContain("Paste the job description");
    expect(setupSource).toContain("Current job title");
    expect(setupSource).toContain("Your updated CV / resume (required)");
    // Both: required position/level + language dropdowns.
    expect(setupSource).toContain("Position / level you are preparing for");
    expect(setupSource).toContain("Practice language — Sara replies in");
    // Confirmation card: details/agenda left, requirements right.
    expect(setupSource).toContain("Your role / agenda");
    expect(setupSource).toContain("Session details");
    expect(setupSource).toContain("Test microphone");
    expect(setupSource).toContain("Keep your internet connected");
    expect(setupSource).toContain("Start coaching with Sara");
    // Specific-job mode is coaching for one job (2026-12-25), not no-hints.
    expect(MAIN_MODES[1].text).toContain("coaches you for that exact job");
    expect(MAIN_MODES[1].text).not.toContain("no hints");
    expect(setupSource).toContain("Start specific-job coaching with Sara");
    expect(setupSource).toContain("Specific job you are practising for");
    expect(setupSource).not.toContain("Start specific-job interview");
    expect(setupSource).toContain("Start real interview with Sara");
    expect(setupSource).toContain('next.set("autostart", "1")');
    // Excluded reference features stay out.
    expect(setupSource).not.toContain("Cover letter");
    expect(setupSource).not.toContain("Trivia");
    expect(setupSource).not.toContain("minutes left");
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
    expect(appSource).toContain('path="/interview-setup"');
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
