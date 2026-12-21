/**
 * Tests for the QA fixes of 2026-11-29 (pure helpers, no DB, no network):
 * plural/alias skill match, template interviewer, Hindi-script guard,
 * per-answer feedback, words per minute, job reason wording, the three
 * interview modes and the English check.
 */
import { describe, expect, it } from "vitest";
import { pluralForms, textHasSkill } from "./skillMatch.js";
import { parseCvText } from "./cvParser.js";
import {
  SCRIPT_FALLBACK,
  REASK,
  hasDevanagari,
  looksLikeGibberish,
  shortEducation,
} from "./templateCoach.js";
import {
  SARA_PERSONA,
  buildLiveSystemInstruction,
  buildLocalQuestionPlan,
  buildQuestionPlan,
  buildTextSystemInstruction,
  coachModeFromTitle,
  coachModeInstruction,
  parseCoachMode,
  sessionTitle,
  templateInterviewerReply,
  type LiveTurn,
} from "./liveInterview.js";
import {
  buildAnswerFeedback,
  mergeFeedback,
  parseGeminiFeedback,
  parseSpokenTiming,
  wordsPerMinute,
} from "./answerFeedback.js";
import { matchReason } from "./jobDiscovery.js";
import { parseGeminiEnglishCheck, templateEnglishCheck } from "./englishCheck.js";

describe("plural / alias skill match (QA P1-2)", () => {
  it("REST APIs counts as REST API, and the other way round", () => {
    expect(textHasSkill("I build REST APIs with Express", "REST API")).toBe(true);
    expect(textHasSkill("rest api , react", "REST APIs")).toBe(true);
    expect(textHasSkill("RESTful API design", "REST API")).toBe(true);
  });
  it("does not over-match short words", () => {
    expect(textHasSkill("cs student", "C")).toBe(false);
    expect(textHasSkill("aw shucks", "AWS")).toBe(false);
    expect(textHasSkill("Express and Node", "Express")).toBe(true);
    expect(pluralForms("aws")).toEqual([]);
    expect(pluralForms("express")).toEqual([]);
  });
  it("the CV parser finds plural skills", () => {
    expect(parseCvText("Skills: REST APIs, Git").fields.skills).toEqual(expect.arrayContaining(["rest api", "git"]));
  });
});

describe("template interviewer (QA P2)", () => {
  const fields = { name: "Muhammad Huzaifa", skills: ["React", "Node.js"], education: ["Final-year BS Computer Science student with hands-on experience in web apps"] } as any;
  const plan = buildQuestionPlan(fields);
  const localPlan = buildLocalQuestionPlan(fields);
  const t = (role: LiveTurn["role"], content: string): LiveTurn => ({ role, content });

  it("uses the short degree name, not the CV summary sentence", () => {
    expect(shortEducation(fields.education[0])).toBe("BS Computer Science");
    expect(plan.join(" ")).not.toContain("hands-on experience");
  });
  it("re-asks the SAME question on gibberish, once", () => {
    expect(looksLikeGibberish("sdfkj qwrtp zxcvb")).toBe(true);
    expect(looksLikeGibberish("I worked on a React project")).toBe(false);
    const turns = [t("interviewer", `Hello. ${plan[0]}`), t("candidate", "sdfkj qwrtp zxcvb")];
    const r = templateInterviewerReply({ candidateName: "Huzaifa", plan, localPlan, turns, phase: "question" as any });
    expect(r.text.startsWith(REASK.en)).toBe(true);
    expect(r.text).toContain(plan[0]);
    // A second mash moves on instead of looping.
    const r2 = templateInterviewerReply({
      candidateName: "Huzaifa", plan, localPlan, phase: "question" as any,
      turns: [...turns, t("interviewer", r.text), t("candidate", "sdfkj qwrtp zxcvb")],
    });
    expect(r2.text.startsWith(REASK.en)).toBe(false);
  });
  it("replies in Roman Urdu / Urdu script when he does — never Devanagari", () => {
    const roman = templateInterviewerReply({
      candidateName: "Huzaifa", plan, localPlan, phase: "question" as any,
      turns: [t("interviewer", plan[0]), t("candidate", "main final year ka student hoon aur web developer banna chahta hoon")],
    });
    expect(roman.text).toContain(localPlan[1]["roman-ur"]);
    const urdu = templateInterviewerReply({
      candidateName: "Huzaifa", plan, localPlan, phase: "question" as any,
      turns: [t("interviewer", plan[0]), t("candidate", "میں کمپیوٹر سائنس کا طالب علم ہوں اور ویب ڈویلپر بننا چاہتا ہوں")],
    });
    expect(urdu.text).toContain(localPlan[1].ur);
    for (const x of [roman.text, urdu.text, ...Object.values(SCRIPT_FALLBACK)]) expect(hasDevanagari(x)).toBe(false);
    expect(hasDevanagari("आप")).toBe(true);
  });
});

describe("per-answer feedback + words per minute (QA P1-4/P1-5)", () => {
  const turns: Array<{ role: "interviewer" | "candidate"; content: string }> = [
    { role: "interviewer", content: "Tell me about a project you built." },
    { role: "candidate", content: "yes" },
    { role: "interviewer", content: "Tell me about a project you built." },
    { role: "candidate", content: "I built a job portal in React with my team for our final year project." },
  ];
  it("skips small talk and gives one item per real answer", () => {
    const f = buildAnswerFeedback(turns);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ n: 1, source: "template" });
    expect(f[0].improve).toMatch(/result/i);
  });
  it("Gemini wording is validated and merged; numbers stay counted", () => {
    const base = buildAnswerFeedback(turns);
    const notes = parseGeminiFeedback([{ n: 1, good: "Clear.", improve: "Add a number." }, { n: 9, good: "x", improve: "y" }, "junk"], base.length);
    expect(Object.keys(notes)).toEqual(["1"]);
    const merged = mergeFeedback(base, notes);
    expect(merged[0]).toMatchObject({ source: "gemini", improve: "Add a number.", words: base[0].words });
  });
  it("words per minute only from real measured time", () => {
    expect(wordsPerMinute(parseSpokenTiming({ spokenWords: 260, spokenSeconds: 120 }))).toBe(130);
    expect(wordsPerMinute(parseSpokenTiming({ spokenWords: 5, spokenSeconds: 3 }))).toBeNull();
    expect(parseSpokenTiming({ spokenWords: "x" })).toBeNull();
    expect(parseSpokenTiming(null)).toBeNull();
  });
});

describe("job reason wording (QA P2)", () => {
  it("says 'Your CV lists' for CV skills and 'you mentioned' only for interview words", () => {
    const r = matchReason(["python", "docker"], "backend work", "Skills: Python, SQL");
    expect(r).toBe("Your CV lists python and you mentioned docker in the interview — that fits backend work.");
    expect(matchReason(["python"], "x")).toBe("You mentioned python — that fits x.");
  });
});

describe("three interview modes", () => {
  it("parses and stores the mode in the title (old titles = coach)", () => {
    expect(parseCoachMode("teach")).toBe("teach");
    expect(parseCoachMode("real")).toBe("real");
    expect(parseCoachMode("bad")).toBe("coach");
    for (const m of ["coach", "real", "teach"] as const) expect(coachModeFromTitle(sessionTitle("Huzaifa", m))).toBe(m);
    expect(coachModeFromTitle("Live interview — Huzaifa")).toBe("coach");
    expect(sessionTitle("x".repeat(300), "teach").length).toBeLessThanOrEqual(200);
    expect(coachModeFromTitle(sessionTitle("x".repeat(300), "teach"))).toBe("teach");
  });
  it("each mode has an explicit line in BOTH the live and text instructions", () => {
    const ctx = { candidateName: "Huzaifa", cvMatrix: "Skills: React", topics: ["projects"] };
    const lines = { coach: "This session is in COACH mode", real: "This session is in REAL mode", teach: "This session is in ENGLISH SPOKEN AND COMMUNICATION mode" };
    for (const [mode, line] of Object.entries(lines)) {
      const live = buildLiveSystemInstruction({ ...ctx, coachMode: mode as any });
      const text = buildTextSystemInstruction({ ...ctx, coachMode: mode as any, turns: [], phase: "opening" as any, language: "en", urduVoice: false });
      expect(live).toContain(line);
      expect(text).toContain(line);
      // Voice switch phrases still work in every mode.
      expect(live).toContain('"real mode" / "no hints"');
      expect(live).toContain('"teach me" / "learn to speak"');
    }
    expect(buildLiveSystemInstruction(ctx)).toContain("This session is in COACH mode");
  });
  it("persona: COACH uses easy words; ENGLISH SPOKEN corrects alongside", () => {
    expect(SARA_PERSONA).toContain("COACH mode (the default): coach live, in EASY words");
    expect(SARA_PERSONA).toContain("ENGLISH SPOKEN AND COMMUNICATION mode");
    for (const line of ["wrong sentence", "wrong verb or tense", "weak word", "Roman Urdu", "any mood"]) {
      expect(SARA_PERSONA).toContain(line);
    }
    expect(SARA_PERSONA).not.toContain("PRACTICE mode");
    expect(coachModeInstruction("real")).toContain("English check");
  });
});

describe("English check (real interview mode)", () => {
  const T = (content: string) => ({ role: "candidate" as const, content });
  it("template rules find common mistakes and quote only his words", () => {
    const answers = [
      "I have did three projects. I didn't went to any bootcamp.",
      "He don't like testing but we is fixing it.",
      "um so like I um basically like made a app for my um shop.",
      "main ne React mein kaam kiya hai aur mujhe pasand hai",
    ];
    const r = templateEnglishCheck([{ role: "interviewer", content: "Q?" }, ...answers.map(T)]);
    expect(r).toMatchObject({ source: "template", checkedAnswers: 3, skippedUrdu: 1 });
    const kinds = r.items.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(["tense", "word", "filler"]));
    for (const it of r.items) {
      expect(answers.some((a) => a.includes(it.said))).toBe(true);
      expect(it.better).not.toBe(it.said);
    }
    expect(r.items.find((i) => i.said.includes("have did"))?.better).toContain("have done");
    expect(r.items.find((i) => i.said.includes("didn't went"))?.better).toContain("didn't go");
  });
  it("correct English gives NO items (never invents mistakes)", () => {
    const r = templateEnglishCheck([
      T("I have done three projects in React and Node. I built an app for a university shop."),
      T("I didn't go to a bootcamp; I learned online. He doesn't like testing, but we are fixing it."),
      T("A user can sign up with a one-time code."),
    ]);
    expect(r.items).toEqual([]);
    expect(r.checkedAnswers).toBe(3);
  });
  it("Gemini items must be his exact words; bad items are dropped", () => {
    const turns = [T("I am work on React since two year.")];
    const r = parseGeminiEnglishCheck(
      [
        { kind: "tense", said: "I am work on React since two year", better: "I have worked with React for two years", why: "x" },
        { kind: "word", said: "I goed home", better: "I went home", why: "invented" },
        { kind: "word", said: "I am work", better: "I am work", why: "no change" },
        { said: "React", better: "", why: "" },
      ],
      turns
    );
    expect(r?.items.map((i) => i.said)).toEqual(["I am work on React since two year"]);
    expect(parseGeminiEnglishCheck("nope", turns)).toBeNull();
  });
});
