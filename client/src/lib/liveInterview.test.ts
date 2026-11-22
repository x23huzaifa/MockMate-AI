import { describe, expect, it } from "vitest";
import {
  SILENCE_MS,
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
