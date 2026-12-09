/**
 * Tests for client/src/lib/practiceStreak.ts (pure text helpers).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPracticeStreak, parseStreak, PRACTICE_REMINDER_TEXT, shouldShowReminder, streakLabel } from "./practiceStreak";

afterEach(() => vi.unstubAllGlobals());

describe("streakLabel", () => {
  it("builds the badge text", () => {
    expect(streakLabel(3)).toBe("3-day practice streak");
    expect(streakLabel(1)).toBe("1-day practice streak");
  });
  it("is empty for no streak or bad input", () => {
    expect(streakLabel(0)).toBe("");
    expect(streakLabel(-2)).toBe("");
    expect(streakLabel(NaN)).toBe("");
    expect(streakLabel(2.5)).toBe("");
  });
});

describe("reminder", () => {
  it("shows only when today is not practised", () => {
    expect(shouldShowReminder({ streakDays: 2, practicedToday: false, lastPracticeDate: "2026-11-28" })).toBe(true);
    expect(shouldShowReminder({ streakDays: 3, practicedToday: true, lastPracticeDate: "2026-11-29" })).toBe(false);
    expect(shouldShowReminder(null)).toBe(false);
  });
  it("uses the agreed Roman Urdu line", () => {
    expect(PRACTICE_REMINDER_TEXT).toBe("Aaj ki 5-minute practice baaki hai");
  });
});

describe("parseStreak / fetchPracticeStreak", () => {
  it("accepts a good reply and rejects junk", () => {
    expect(parseStreak({ streakDays: 2, practicedToday: true, lastPracticeDate: "2026-11-29" })).toEqual({
      streakDays: 2,
      practicedToday: true,
      lastPracticeDate: "2026-11-29",
    });
    expect(parseStreak({ streakDays: "2", practicedToday: true })).toBeNull();
    expect(parseStreak(null)).toBeNull();
  });
  it("returns null on a server error instead of throwing", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
    expect(await fetchPracticeStreak()).toBeNull();
  });
});
