import { describe, expect, it } from "vitest";
import {
  FILLER_MIN_WORDS,
  pastInterviewDate,
  pastInterviewStats,
  showFillerRate,
  CHAT_MAX_LINES,
  SILENCE_MS,
  addToChat,
  formatClock,
  initialSilenceState,
  isBargeIn,
  orbLabel,
  parseSseBuffer,
  recognitionLocaleFor,
  shouldAutoSend,
  silenceReducer,
  spokenSoFar,
  takeSpeakableSentences,
  ttsLangFor,
  emptyPanelText,
  groupSkillGap,
  pickLatestReadyCv,
} from "./liveInterview";

describe("silence auto-send (no submit button)", () => {
  it("does not send before any speech", () => {
    expect(shouldAutoSend(initialSilenceState(), 10_000)).toBe(false);
  });
  it("sends after SILENCE_MS of quiet following speech", () => {
    let s = silenceReducer(initialSilenceState(), { type: "result", finalText: "", interim: "I am a", at: 1000 });
    expect(shouldAutoSend(s, 1000 + SILENCE_MS - 1)).toBe(false);
    s = silenceReducer(s, { type: "result", finalText: "I am a student", interim: "", at: 1500 });
    expect(shouldAutoSend(s, 1500 + SILENCE_MS - 100)).toBe(false);
    expect(shouldAutoSend(s, 1500 + SILENCE_MS)).toBe(true);
    expect(spokenSoFar(s)).toBe("I am a student");
  });
  it("new speech pushes the deadline back", () => {
    let s = silenceReducer(initialSilenceState(), { type: "result", finalText: "Hello", interim: "", at: 0 });
    s = silenceReducer(s, { type: "result", finalText: "", interim: "my name", at: 1700 });
    expect(shouldAutoSend(s, 2000)).toBe(false);
    expect(spokenSoFar(s)).toBe("Hello my name");
  });
  it("appends finals and resets", () => {
    let s = silenceReducer(initialSilenceState(), { type: "result", finalText: "one", interim: "", at: 0 });
    s = silenceReducer(s, { type: "result", finalText: "two", interim: "", at: 1 });
    expect(s.finalText).toBe("one two");
    expect(silenceReducer(s, { type: "reset" })).toEqual(initialSilenceState());
  });
  it("ignores a 1-char noise", () => {
    const s = silenceReducer(initialSilenceState(), { type: "result", finalText: "a", interim: "", at: 0 });
    expect(shouldAutoSend(s, 99_999)).toBe(false);
  });
});

describe("sentence splitter for live speech", () => {
  it("splits complete sentences and keeps the rest", () => {
    expect(takeSpeakableSentences("Hello Huzaifa. Welcome! Tell me")).toEqual({
      sentences: ["Hello Huzaifa.", "Welcome!"],
      rest: " Tell me",
    });
  });
  it("handles Urdu full stop and question mark", () => {
    const r = takeSpeakableSentences("آپ کیسے ہیں؟ بتائیں۔ اور");
    expect(r.sentences).toEqual(["آپ کیسے ہیں؟", "بتائیں۔"]);
  });
  it("does not split decimals like Node.js mid-word", () => {
    expect(takeSpeakableSentences("You used Node.js before").sentences).toEqual([]);
  });
});

describe("SSE parser", () => {
  it("parses frames and keeps partial", () => {
    const buf = 'event: meta\ndata: {"provider":"gemini"}\n\nevent: delta\ndata: {"text":"Hi"}\n\nevent: del';
    const r = parseSseBuffer(buf);
    expect(r.frames).toEqual([
      { event: "meta", data: { provider: "gemini" } },
      { event: "delta", data: { text: "Hi" } },
    ]);
    expect(r.rest).toBe("event: del");
  });
});

describe("barge-in guard", () => {
  it("echo of the interviewer is not a barge-in", () => {
    expect(isBargeIn("tell me about your project", "Tell me about your final year project.")).toBe(false);
  });
  it("short noise is not a barge-in", () => {
    expect(isBargeIn("uh ok", "Tell me about yourself.")).toBe(false);
  });
  it("new words from the candidate are a barge-in", () => {
    expect(isBargeIn("sorry can I add something", "Tell me about yourself.")).toBe(true);
  });
});

describe("misc", () => {
  it("locales", () => {
    expect(recognitionLocaleFor("en")).toBe("en-US");
    expect(recognitionLocaleFor("ur")).toBe("ur-PK");
    expect(ttsLangFor("ur", true)).toBe("ur-PK");
    expect(ttsLangFor("ur", false)).toBe("en-US");
    expect(ttsLangFor("roman-ur", true)).toBe("en-US");
  });
  it("labels + clock", () => {
    expect(orbLabel("listening")).toBe("Listening…");
    expect(orbLabel("idle")).toBe("");
    expect(formatClock(75)).toBe("1:15");
  });
});

describe("returning user CV reuse", () => {
  it("picks the newest READY CV, ignores failed/processing", () => {
    const list = [
      { id: 3, status: "failed", originalFilename: "bad.pdf", createdAt: "2026-11-21T18:00:00Z" },
      { id: 2, status: "ready", originalFilename: "new.pdf", createdAt: "2026-11-21T17:00:00Z" },
      { id: 1, status: "ready", originalFilename: "old.docx", createdAt: "2026-11-20T10:00:00Z" },
      { id: 4, status: "processing", originalFilename: "wip.pdf", createdAt: "2026-11-21T19:00:00Z" },
    ];
    expect(pickLatestReadyCv(list)?.originalFilename).toBe("new.pdf");
  });
  it("null when there is no usable CV", () => {
    expect(pickLatestReadyCv([])).toBeNull();
    expect(pickLatestReadyCv([{ id: 1, status: "failed", originalFilename: "x.pdf", createdAt: null }])).toBeNull();
  });
  it("prefers the chosen default CV while it is ready", () => {
    const list = [
      { id: 2, status: "ready", originalFilename: "new.pdf", createdAt: "2026-11-21T17:00:00Z" },
      { id: 1, status: "ready", originalFilename: "default.pdf", createdAt: "2026-11-20T10:00:00Z" },
    ];
    expect(pickLatestReadyCv(list, 1)?.originalFilename).toBe("default.pdf");
    expect(pickLatestReadyCv(list, 99)?.originalFilename).toBe("new.pdf");
    expect(
      pickLatestReadyCv(
        [
          { id: 1, status: "failed", originalFilename: "default.pdf", createdAt: null },
          { id: 2, status: "ready", originalFilename: "new.pdf", createdAt: "2026-11-21T17:00:00Z" },
        ],
        1
      )?.originalFilename
    ).toBe("new.pdf");
  });
  it("falls back to id order when dates are missing", () => {
    const list = [
      { id: 5, status: "ready", originalFilename: "a.pdf", createdAt: null },
      { id: 9, status: "ready", originalFilename: "b.pdf", createdAt: null },
    ];
    expect(pickLatestReadyCv(list)?.id).toBe(9);
  });
});

describe("end-screen empty panels", () => {
  it("never blank", () => {
    expect(emptyPanelText("jobs", true)).toMatch(/No job matches yet/);
    expect(emptyPanelText("gap", true)).toMatch(/No skill gap yet/);
    expect(emptyPanelText("jobs", false)).toMatch(/could not be loaded/);
  });
});

describe("chat transcript (You / Sara)", () => {
  it("live pieces join the speaker's line; a new speaker starts a new line", () => {
    let c = addToChat([], "sara", "Hello Huzaifa,", "piece");
    c = addToChat(c, "sara", " how are you?", "piece");
    c = addToChat(c, "you", "Theek  hoon", "piece");
    expect(c).toEqual([
      { who: "sara", text: "Hello Huzaifa, how are you?" },
      { who: "you", text: "Theek hoon" },
    ]);
  });
  it("a whole turn (typed answer) always gets its own line; blanks are ignored", () => {
    let c = addToChat([], "you", "I said this", "piece");
    c = addToChat(c, "you", "  and typed this ", "turn");
    c = addToChat(c, "you", "   ", "turn");
    expect(c).toEqual([
      { who: "you", text: "I said this" },
      { who: "you", text: "and typed this" },
    ]);
  });
  it("keeps only the newest CHAT_MAX_LINES lines", () => {
    let c = addToChat([], "you", "line 0", "turn");
    for (let i = 1; i <= CHAT_MAX_LINES; i++) c = addToChat(c, i % 2 ? "sara" : "you", `line ${i}`, "turn");
    expect(c).toHaveLength(CHAT_MAX_LINES);
    expect(c[0].text).toBe("line 1");
  });
});

describe("skill gap groups", () => {
  it("to-learn first, then shown, then on CV; empty groups dropped", () => {
    const g = groupSkillGap([
      { skill: "React", status: "on-cv" as const },
      { skill: "Docker", status: "missing" as const },
    ]);
    expect(g.map((x) => x.status)).toEqual(["missing", "on-cv"]);
    expect(g[0].items[0].skill).toBe("Docker");
  });
});

describe("resultOverview (end-screen numbers)", async () => {
  const { resultOverview } = await import("./liveInterview");
  it("computes readiness / to-learn / top match from real data", () => {
    expect(
      resultOverview({
        jobs: [{ matchPercent: 56 }, { matchPercent: null }, { matchPercent: 33 }],
        skillGap: [{ status: "on-cv" }, { status: "shown-in-interview" }, { status: "missing" }, { status: "missing" }],
      })
    ).toEqual({ readiness: 50, toLearn: 2, topMatch: 56 });
  });
  it("no data → nulls, no invented score", () => {
    expect(resultOverview(null)).toBeNull();
    expect(resultOverview({ jobs: [], skillGap: [] })).toEqual({ readiness: null, toLearn: 0, topMatch: null });
  });
});

describe("past interviews (fix P0-2)", () => {
  it("formats the date in the given zone, empty for junk", () => {
    expect(pastInterviewDate("2026-11-28T19:20:00.000Z", "en-GB", "Asia/Karachi")).toContain("29 Nov 2026");
    expect(pastInterviewDate("not a date")).toBe("");
  });
  it("stat line shows readiness, skills to learn and answers", () => {
    expect(pastInterviewStats({ readiness: 60, toLearn: 2, answerCount: 5 })).toBe("60% ready · 2 to learn · 5 answers");
    expect(pastInterviewStats({ readiness: null, toLearn: 0, answerCount: 1 })).toBe("0 to learn · 1 answer");
    expect(pastInterviewStats({ readiness: 100, toLearn: 0, answerCount: null })).toBe("100% ready · 0 to learn");
  });
  it("filler rate only with enough words", () => {
    expect(showFillerRate(undefined)).toBe(false);
    expect(showFillerRate({ wordCount: FILLER_MIN_WORDS - 1 })).toBe(false);
    expect(showFillerRate({ wordCount: FILLER_MIN_WORDS })).toBe(true);
  });
});

describe("results failure text (laptop fix 2026-11-29)", () => {
  it("tells him to Try again, not to redo the whole interview", () => {
    expect(emptyPanelText("gap", false)).toBe("Results could not be loaded. Tap Try again above.");
    expect(emptyPanelText("jobs", false)).not.toMatch(/new interview/i);
  });
});

describe("chat never shows Hindi letters (Urdu fix 2026-11-29)", () => {
  it("his words heard in Devanagari are shown in Urdu script", () => {
    const lines = addToChat([], "you", "मैं ने कंप्यूटर साइंस पढ़ी है", "turn");
    expect(lines[0].text).toBe("میں نے کمپیوٹر سائنس پڑھی ہے");
  });
  it("English is untouched", () => {
    expect(addToChat([], "sara", "Tell me about your project.", "turn")[0].text).toBe("Tell me about your project.");
  });
});

describe("streamed pieces keep their spaces (fix 2026-11-29)", () => {
  it("\"I'll \" + \"be your\" is not glued together", () => {
    let c = addToChat([], "sara", "Hello Huzaifa, welcome. I'll ", "piece");
    c = addToChat(c, "sara", "be your interviewer today ", "piece");
    expect(c[0].text.trim()).toBe("Hello Huzaifa, welcome. I'll be your interviewer today");
  });
});
