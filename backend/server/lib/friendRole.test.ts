/**
 * Tests for the 4th mode (Friend chat / English practice) and the job
 * role picker (2026-11-29): both are kept in the session title, so they
 * must survive a round trip, reach Sara's instructions, and friend chat
 * must never produce interview scores.
 */
import { describe, expect, it } from "vitest";
import {
  buildInterviewTopics,
  buildLiveSystemInstruction,
  buildTextSystemInstruction,
  cleanTargetRole,
  coachModeFromTitle,
  isInterviewMode,
  roleInstruction,
  SARA_PERSONA,
  sessionTitle,
  targetRoleFromTitle,
  TARGET_ROLE_MAX,
  type LiveTurn,
} from "./liveInterview.js";
import { buildEndResult } from "../routes/liveInterview.js";
import { parseCvText } from "./cvParser.js";

const CV = parseCvText("Muhammad Huzaifa\nSkills: React, Node.js, MySQL\nProjects: MockMate AI").fields;
const base = { candidateName: "Huzaifa", cvMatrix: "Skills: React", topics: buildInterviewTopics(CV) };

describe("session title keeps mode + role (no database change)", () => {
  it("round-trips every mode with and without a role", () => {
    for (const mode of ["coach", "real", "teach", "friend"] as const) {
      const t = sessionTitle("Huzaifa", mode, "Frontend Developer");
      expect(coachModeFromTitle(t)).toBe(mode);
      expect(targetRoleFromTitle(t)).toBe("Frontend Developer");
      expect(targetRoleFromTitle(sessionTitle("Huzaifa", mode))).toBe("");
      expect(coachModeFromTitle(sessionTitle("Huzaifa", mode))).toBe(mode);
    }
  });
  it("old titles with no tag read as coach mode, no role", () => {
    expect(coachModeFromTitle("Live interview — Huzaifa")).toBe("coach");
    expect(targetRoleFromTitle("Live interview — Huzaifa")).toBe("");
  });
  it("a name containing a mode word cannot fool the mode", () => {
    expect(coachModeFromTitle(sessionTitle("Ali [real]", "friend"))).toBe("friend");
  });
  it("title stays within 200 characters even with a long name", () => {
    const t = sessionTitle("x".repeat(300), "teach", "Backend Developer");
    expect(t.length).toBeLessThanOrEqual(200);
    expect(coachModeFromTitle(t)).toBe("teach");
    expect(targetRoleFromTitle(t)).toBe("Backend Developer");
  });
});

describe("cleanTargetRole", () => {
  it("strips brackets, new lines and tags, and caps the length", () => {
    expect(cleanTargetRole("  Frontend\nDeveloper {x} <b> ")).toBe("Frontend Developer x b");
    expect(cleanTargetRole("a".repeat(200)).length).toBe(TARGET_ROLE_MAX);
    expect(cleanTargetRole(42)).toBe("");
  });
});

describe("role reaches Sara (live + text)", () => {
  it("adds a role line in interview modes, none in friend chat", () => {
    expect(roleInstruction("Data Analyst", "coach")).toContain('"Data Analyst"');
    expect(roleInstruction("Data Analyst", "friend")).toBe("");
    expect(roleInstruction("", "real")).toBe("");
  });
  it("both system instructions carry the role", () => {
    const ctx = { ...base, coachMode: "real" as const, targetRole: "Frontend Developer" };
    expect(buildLiveSystemInstruction(ctx)).toContain("Frontend Developer");
    expect(buildTextSystemInstruction({ ...ctx, turns: [], phase: "opening", language: "en", urduVoice: false })).toContain(
      "Frontend Developer"
    );
  });
});

describe("friend mode", () => {
  it("is not an interview mode", () => {
    expect(isInterviewMode("friend")).toBe(false);
    expect(isInterviewMode("coach")).toBe(true);
  });
  it("persona describes three modes; friendly talk inside English (2026-12-21)", () => {
    expect(SARA_PERSONA).toMatch(/three modes/i);
    expect(SARA_PERSONA).toMatch(/ENGLISH SPOKEN AND COMMUNICATION mode/);
    expect(SARA_PERSONA).toMatch(/Old FRIEND sessions only/);
  });
  it("live + text instructions both say FRIEND mode, not an interview", () => {
    const ctx = { ...base, coachMode: "friend" as const };
    const live = buildLiveSystemInstruction(ctx);
    const text = buildTextSystemInstruction({ ...ctx, turns: [], phase: "opening", language: "en", urduVoice: false });
    for (const p of [live, text]) {
      expect(p).toContain("This session is in FRIEND mode");
      expect(p).toMatch(/NOT an interview/);
      expect(p).toMatch(/just chat/);
    }
  });
  it("results: no jobs, no skill gap, no scores — only tips from his own words", async () => {
    const turns: LiveTurn[] = [
      { role: "interviewer", content: "Hi! How was your day?" },
      { role: "candidate", content: "Yesterday I go to the market with my friend and we buyed some fruits." },
    ];
    const r = await buildEndResult(CV, turns, { coachMode: "friend" });
    expect(r.mode).toBe("friend");
    expect(r.jobs).toEqual([]);
    expect(r.skillGap).toEqual([]);
    expect(r.answerFeedback).toEqual([]);
    const said = turns[1].content.toLowerCase();
    for (const item of r.englishCheck?.items ?? []) {
      // Never invent: every quoted piece must be his own words.
      expect(said).toContain(item.said.toLowerCase());
    }
  });
});

describe("template fallback follows the mode (2026-11-29)", async () => {
  const { templateInterviewerReply } = await import("./liveInterview.js");
  const { templateEnglishCheck, quickEnglishTip } = await import("./englishCheck.js");
  const plan = ["Tell me about yourself."];
  it("friend + teach openings are not interview openings", () => {
    const f = templateInterviewerReply({ candidateName: "Huzaifa", plan, turns: [], phase: "opening", mode: "friend" });
    expect(f.text).toMatch(/No interview today/);
    expect(f.text).not.toMatch(/interviewer/);
    const t = templateInterviewerReply({ candidateName: "Huzaifa", plan, turns: [], phase: "opening", mode: "teach" });
    expect(t.text).toMatch(/Lesson 1/);
  });
  it("friend replies in Roman Urdu when he does", () => {
    const turns = [
      { role: "interviewer" as const, content: "How was your day today?" },
      { role: "candidate" as const, content: "Aaj ka din bohat acha tha yaar, university gaya tha" },
    ];
    const r = templateInterviewerReply({ candidateName: "Huzaifa", plan, turns, phase: "questioning", mode: "friend" });
    expect(r.text).toMatch(/Farigh waqt/);
  });
  it("tip shows in coach, never in real mode", () => {
    const turns = [
      { role: "interviewer" as const, content: "Q?" },
      { role: "candidate" as const, content: "Yesterday I go to university and I builded the login page." },
    ];
    const tip = quickEnglishTip(turns);
    expect(tip).toBe('Small tip: try saying "Yesterday I went to university and I built the login page."');
    const coach = templateInterviewerReply({ candidateName: "H", plan: ["a", "b"], turns, phase: "questioning", mode: "coach", tip });
    const real = templateInterviewerReply({ candidateName: "H", plan: ["a", "b"], turns, phase: "questioning", mode: "real", tip });
    expect(coach.text).toContain("Small tip");
    expect(real.text).not.toContain("Small tip");
  });
  it("English check catches 'Yesterday I go' and 'builded', quoting only his words", () => {
    const said = "Yesterday I go to university and I builded the login page.";
    const r = templateEnglishCheck([{ role: "candidate", content: said }]);
    const betters = r.items.map((i) => i.better);
    expect(betters.some((b) => b.includes("Yesterday I went"))).toBe(true);
    expect(betters.some((b) => b.includes("I built"))).toBe(true);
    for (const i of r.items) expect(said).toContain(i.said);
  });
  it("does not flag correct English", () => {
    const r = templateEnglishCheck([{ role: "candidate", content: "Yesterday I went to university and built the login page." }]);
    expect(r.items).toEqual([]);
  });
});
