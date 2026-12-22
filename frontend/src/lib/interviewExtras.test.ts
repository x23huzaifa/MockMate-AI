import { describe, expect, it } from "vitest";
import {
  COACH_MODES,
  addSpokenAnswer,
  chatFromTurns,
  POSITION_LEVELS,
  SESSION_LANGUAGES,
  parseCoachMode,
  parseInterviewMode,
  parseModeSetup,
  parseSavedSession,
  replaceLastSara,
  showsTypeBox,
  speechRows,
  usesVoice,
} from "./interviewExtras";
import { initialSilenceState, silenceReducer } from "./liveInterview";

describe("interview mode picker", () => {
  it("voice only hides the type box; text only uses no mic", () => {
    expect(parseInterviewMode("voice")).toBe("voice");
    expect(parseInterviewMode("junk")).toBe("both");
    expect(showsTypeBox("voice")).toBe(false);
    expect(showsTypeBox("text")).toBe(true);
    expect(usesVoice("text")).toBe(false);
    expect(usesVoice("both")).toBe(true);
  });
  it("four modes, coach is the default; old friend lands in English", () => {
    expect(COACH_MODES.map((m) => m.id)).toEqual(["coach", "job", "real", "teach"]);
    expect(COACH_MODES[1].label).toBe("Practise for a specific job");
    expect(COACH_MODES[2].label).toBe("Real interview + English check");
    expect(COACH_MODES[3].label).toBe("English Spoken and Communication");
    expect(parseCoachMode("job")).toBe("job");
    expect(parseCoachMode(null)).toBe("coach");
    expect(parseCoachMode("teach")).toBe("teach");
    expect(parseCoachMode("friend")).toBe("teach");
  });
});

describe("resume after refresh", () => {
  it("parses only a valid saved session", () => {
    expect(parseSavedSession(JSON.stringify({ sessionId: 4, cvId: 2, mode: "text" }))).toEqual({ sessionId: 4, cvId: 2, mode: "text" });
    expect(parseSavedSession("{bad")).toBeNull();
    expect(parseSavedSession(JSON.stringify({ sessionId: -1, cvId: 2 }))).toBeNull();
    expect(parseSavedSession(null)).toBeNull();
  });
  it("turns saved turns back into chat lines", () => {
    expect(chatFromTurns([{ role: "interviewer", content: "Hi" }, { role: "candidate", content: " me " }, { role: "candidate", content: " " }])).toEqual([
      { who: "sara", text: "Hi" },
      { who: "you", text: "me" },
    ]);
  });
});

describe("Hindi-script replace + timing + speech rows", () => {
  it("replaces Sara's newest line only", () => {
    const lines = [{ who: "sara" as const, text: "Q1" }, { who: "you" as const, text: "A" }, { who: "sara" as const, text: "bad" }];
    expect(replaceLastSara(lines, "good").at(-1)).toEqual({ who: "sara", text: "good" });
    expect(replaceLastSara(lines.slice(0, 2), "new")).toHaveLength(3);
  });
  it("measures speaking time from first to last heard", () => {
    let s = silenceReducer(initialSilenceState(), { type: "result", finalText: "I am", interim: "", at: 1000 });
    s = silenceReducer(s, { type: "result", finalText: "a student", interim: "", at: 4000 });
    expect(s.firstHeardAt).toBe(1000);
    const t = addSpokenAnswer({ spokenWords: 0, spokenSeconds: 0 }, "I am a student", s.firstHeardAt, s.lastHeardAt);
    expect(t).toEqual({ spokenWords: 4, spokenSeconds: 3 });
    expect(addSpokenAnswer(t, "x", null, null)).toBe(t);
  });
  it("pace says 'not measured' instead of guessing", () => {
    const rows = speechRows({ answerCount: 2, wordCount: 40, fillerCount: 1, fillerPer100Words: 2.5, wordsPerMinute: null });
    expect(rows.find((r) => r.label === "Speaking pace")?.value).toBe("not measured");
    expect(speechRows({ answerCount: 0, wordCount: 0, fillerCount: 0, fillerPer100Words: 0 })).toEqual([]);
  });
});

describe("mode setup forms (2026-12-21)", () => {
  it("position levels and languages are the agreed dropdowns", () => {
    expect(POSITION_LEVELS.map((l) => l.label)).toEqual([
      "Internship",
      "Junior",
      "Mid-level / Experienced",
      "HR",
      "Manager",
    ]);
    expect(SESSION_LANGUAGES.map((l) => l.label)).toEqual([
      "English",
      "Urdu",
      "English + Roman Urdu mix",
    ]);
  });
  it("a stored setup form parses; English needs level+topic, broken does not", () => {
    const good = JSON.stringify({
      mode: "real",
      cvId: 7,
      cvName: "cv.pdf",
      targetJob: "Frontend Developer",
      positionLevel: "junior",
      language: "urdu",
      skills: ["React"],
      currentJobTitle: "Student",
      company: "",
      jobDescription: "We need React.",
      focus: "Real interview",
    });
    expect(parseModeSetup(good)?.cvId).toBe(7);
    expect(parseModeSetup(good)?.language).toBe("urdu");
    expect(parseModeSetup(null)).toBeNull();
    expect(parseModeSetup("{broken")).toBeNull();
    expect(parseModeSetup(JSON.stringify({ mode: "teach", cvId: 7 }))).toBeNull();
    const english = parseModeSetup(
      JSON.stringify({ mode: "teach", cvId: 7, englishLevel: "beginner", englishTopic: "daily-life" })
    );
    expect(english?.englishLevel).toBe("beginner");
    expect(english?.englishTopic).toBe("daily-life");
    expect(
      parseModeSetup(JSON.stringify({ mode: "coach", cvId: 7, positionLevel: "boss", language: "urdu" }))
    ).toBeNull();
  });
});
