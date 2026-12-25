/**
 * Tests for the new interview-page helpers (2026-11-29 redesign):
 * the chat composer keys, the right-hand sidebar, the result score cards
 * and the job-role suggestions.
 */
import { describe, expect, it } from "vitest";
import { canSend, composerKeyAction, composerRows, counterText, COMPOSER_MAX_ROWS } from "./composer";
import { insertPhrase, latestTip, questionCount, QUICK_PHRASES, skillsTalkedAbout, tipPlaceholder } from "./interviewSidebar";
import { comparisonText, previousResult, readinessOf, scoreCards } from "./resultScores";
import { COMMON_ROLES, roleSuggestions } from "./interviewExtras";
import type { ChatLine } from "./liveInterview";
import type { PastResult } from "./liveInterviewApi";

const sara = (text: string) => ({ who: "sara", text }) as ChatLine;
const you = (text: string) => ({ who: "you", text }) as ChatLine;

describe("composer: Enter sends, Shift+Enter adds a line", () => {
  it("Enter = send", () => expect(composerKeyAction({ key: "Enter", shiftKey: false })).toBe("send"));
  it("Shift+Enter = new line", () => expect(composerKeyAction({ key: "Enter", shiftKey: true })).toBe("newline"));
  it("Enter while typing Urdu with an input method does nothing", () =>
    expect(composerKeyAction({ key: "Enter", shiftKey: false, isComposing: true })).toBe("none"));
  it("other keys do nothing", () => expect(composerKeyAction({ key: "a", shiftKey: false })).toBe("none"));
  it("grows 1–5 rows then stops", () => {
    expect(composerRows("")).toBe(1);
    expect(composerRows("a\nb\nc")).toBe(3);
    expect(composerRows("1\n2\n3\n4\n5\n6\n7")).toBe(COMPOSER_MAX_ROWS);
  });
  it("counter only shows near the limit", () => {
    expect(counterText(100, 2000)).toBeNull();
    expect(counterText(1700, 2000)).toBe("300 left");
    expect(counterText(2100, 2000)).toBe("0 left");
  });
  it("send is disabled for empty or spaces-only text", () => {
    expect(canSend("   \n")).toBe(false);
    expect(canSend(" hi ")).toBe(true);
  });
});

describe("sidebar", () => {
  it("live tip comes only from Sara's own words, newest first", () => {
    const chat = [sara("Good. Try saying: I built the login page."), you("ok"), sara("Next question?")];
    expect(latestTip(chat, "coach")).toBe("Try saying: I built the login page.");
    expect(latestTip([you("try saying hello")], "coach")).toBeNull();
  });
  it("a quoted tip does not swallow the next sentence", () => {
    const chat = [sara('Okay. Small tip: try saying "I built the login page." What did you study?')];
    expect(latestTip(chat, "friend")).toBe('Small tip: try saying "I built the login page."');
  });
  it("real mode shows no tips during the call", () => {
    expect(latestTip([sara("Try saying: hello.")], "real")).toBeNull();
    expect(tipPlaceholder("real")).toMatch(/after the interview/i);
  });
  it("specific-job mode is coaching: live tips show (2026-12-25)", () => {
    expect(latestTip([sara("Good. Try saying: I built the login page.")], "job")).toBe(
      "Try saying: I built the login page."
    );
    expect(tipPlaceholder("job")).toMatch(/coaching tips for this job/i);
  });
  it("ticks a CV skill when he talks about it (plural forms too)", () => {
    const got = skillsTalkedAbout(["React", "REST APIs", "C++", "Java"], [you("I made REST API calls in React"), sara("Java?")]);
    expect([...got].sort()).toEqual(["REST APIs", "React"]);
    expect(skillsTalkedAbout(["Java"], [you("I like JavaScript")]).size).toBe(0);
  });
  it("counts Sara's questions", () => {
    expect(questionCount([sara("Hi! Ready?"), you("yes"), sara("Tell me about React."), sara("Why?")])).toBe(2);
  });
  it("quick phrases insert into the composer", () => {
    expect(QUICK_PHRASES.length).toBeGreaterThan(3);
    expect(insertPhrase("", QUICK_PHRASES[0])).toBe(QUICK_PHRASES[0]);
    expect(insertPhrase("Sorry. ", "Let me think.")).toBe("Sorry. Let me think.");
  });
});

describe("result score cards", () => {
  const r = {
    skillGap: [{ status: "present" }, { status: "missing" }, { status: "shown" }, { status: "missing" }],
    answerFeedback: [{ starScore: 2 }, { starScore: 4 }],
    speech: { fillerPer100Words: 3, wordCount: 120, answerCount: 2 },
    englishCheck: { items: [1, 2], checkedAnswers: 2 },
  };
  it("readiness = skills not missing / all", () => expect(readinessOf(r)).toBe(50));
  it("builds a card per real number", () => {
    const ids = scoreCards(r).map((c) => c.id);
    expect(ids).toEqual(["readiness", "star", "fillers", "length", "english"]);
    expect(scoreCards(r).find((c) => c.id === "star")?.value).toBe("3.0 / 4");
    expect(scoreCards(r).find((c) => c.id === "length")?.value).toBe("60");
  });
  it("friend chat has no score cards", () => expect(scoreCards({ ...r, mode: "friend" })).toEqual([]));
  it("too few words: no filler card", () =>
    expect(scoreCards({ ...r, speech: { fillerPer100Words: 0, wordCount: 5, answerCount: 1 } }).some((c) => c.id === "fillers")).toBe(false));

  const past = (sessionId: number, readiness: number | null, day: number) =>
    ({ sessionId, readiness, createdAt: `2026-11-${String(day).padStart(2, "0")}T10:00:00Z` }) as PastResult;
  it("compares with the interview before this one", () => {
    const rows = [past(3, 70, 29), past(2, 50, 28), past(1, 40, 27)];
    expect(previousResult(rows, 3)?.sessionId).toBe(2);
    expect(comparisonText(70, previousResult(rows, 3))).toBe("Better than last time: +20% role skills ready");
    expect(comparisonText(40, past(2, 50, 28))).toMatch(/-10%/);
    expect(comparisonText(50, past(2, 50, 28))).toBe("Same as last time");
    expect(comparisonText(50, null)).toBeNull();
  });
});

describe("role suggestions", () => {
  it("CV headline first, then roles from skills, no duplicates", () => {
    const s = roleSuggestions("Junior Full-Stack Developer", ["React", "Node.js", "MySQL"]);
    expect(s[0]).toBe("Junior Full-Stack Developer");
    expect(s).toContain("Frontend Developer");
    expect(s).toContain("Full-Stack Developer");
    expect(new Set(s.map((x) => x.toLowerCase())).size).toBe(s.length);
    expect(s.length).toBeLessThanOrEqual(8);
  });
  it("no CV: common roles", () => {
    expect(roleSuggestions(null, [])).toEqual(COMMON_ROLES.slice(0, 8));
  });
});
