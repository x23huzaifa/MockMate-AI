/**
 * Tests for the daily practice streak (server/lib/practiceStreak.ts).
 * All dates are fixed, so the results never depend on when tests run.
 * Pakistan time is UTC+5 with no daylight saving.
 */
import { describe, expect, it } from "vitest";
import { dayKey, previousDayKey, practiceStreak } from "./practiceStreak.js";

// 2026-11-29 12:00 in Pakistan.
const NOW = new Date("2026-11-29T07:00:00Z");
/** A moment at local Pakistan time "YYYY-MM-DDTHH:MM". */
const pk = (local: string) => new Date(`${local}:00+05:00`);

describe("dayKey / previousDayKey", () => {
  it("uses the time zone, not UTC", () => {
    const d = new Date("2026-11-28T19:30:00Z"); // 00:30 on the 29th in PK
    expect(dayKey(d, "Asia/Karachi")).toBe("2026-11-29");
    expect(dayKey(d, "UTC")).toBe("2026-11-28");
  });
  it("steps back across month and year ends", () => {
    expect(previousDayKey("2026-12-01")).toBe("2026-11-30");
    expect(previousDayKey("2027-01-01")).toBe("2026-12-31");
    expect(previousDayKey("2028-03-01")).toBe("2028-02-29");
  });
});

describe("practiceStreak", () => {
  it("empty history → no streak", () => {
    expect(practiceStreak([], NOW)).toEqual({ streakDays: 0, practicedToday: false, lastPracticeDate: null });
  });

  it("practised only today → 1 day", () => {
    expect(practiceStreak([pk("2026-11-29T09:00")], NOW)).toEqual({
      streakDays: 1,
      practicedToday: true,
      lastPracticeDate: "2026-11-29",
    });
  });

  it("three days in a row including today → 3", () => {
    const r = practiceStreak([pk("2026-11-27T10:00"), pk("2026-11-28T22:00"), pk("2026-11-29T08:00")], NOW);
    expect(r.streakDays).toBe(3);
    expect(r.practicedToday).toBe(true);
  });

  it("not yet today but yesterday and before → streak still alive", () => {
    const r = practiceStreak([pk("2026-11-27T10:00"), pk("2026-11-28T10:00")], NOW);
    expect(r).toEqual({ streakDays: 2, practicedToday: false, lastPracticeDate: "2026-11-28" });
  });

  it("missed yesterday and today → streak broken (0)", () => {
    const r = practiceStreak([pk("2026-11-26T10:00"), pk("2026-11-27T10:00")], NOW);
    expect(r).toEqual({ streakDays: 0, practicedToday: false, lastPracticeDate: "2026-11-27" });
  });

  it("a gap stops the count", () => {
    const r = practiceStreak([pk("2026-11-25T10:00"), pk("2026-11-27T10:00"), pk("2026-11-28T10:00"), pk("2026-11-29T10:00")], NOW);
    expect(r.streakDays).toBe(3);
  });

  it("several interviews on one day count as one day", () => {
    const r = practiceStreak([pk("2026-11-29T08:00"), pk("2026-11-29T09:00"), pk("2026-11-29T11:00"), pk("2026-11-28T23:59")], NOW);
    expect(r.streakDays).toBe(2);
  });

  it("midnight edge: 23:59 and 00:01 Pakistan time are different days", () => {
    // UTC dates are both 2026-11-28, but in Pakistan they are the 28th and 29th.
    const late = new Date("2026-11-28T18:59:00Z"); // 23:59 PK on the 28th
    const early = new Date("2026-11-28T19:01:00Z"); // 00:01 PK on the 29th
    const nowPk = new Date("2026-11-28T19:30:00Z"); // 00:30 PK on the 29th
    expect(practiceStreak([late, early], nowPk)).toEqual({
      streakDays: 2,
      practicedToday: true,
      lastPracticeDate: "2026-11-29",
    });
    // In UTC the same two moments fall on one day.
    expect(practiceStreak([late, early], nowPk, "UTC").streakDays).toBe(1);
  });

  it("order of input does not matter", () => {
    const dates = [pk("2026-11-29T08:00"), pk("2026-11-27T08:00"), pk("2026-11-28T08:00")];
    expect(practiceStreak(dates, NOW)).toEqual(practiceStreak([...dates].reverse(), NOW));
  });

  it("ignores invalid dates and future dates", () => {
    const r = practiceStreak([new Date("not a date"), pk("2026-12-05T10:00"), pk("2026-11-28T10:00")], NOW);
    expect(r).toEqual({ streakDays: 1, practicedToday: false, lastPracticeDate: "2026-11-28" });
  });

  it("long streak across a month boundary", () => {
    const dates: Date[] = [];
    for (let d = 20; d <= 30; d++) dates.push(pk(`2026-11-${String(d).padStart(2, "0")}T12:00`));
    for (let d = 1; d <= 3; d++) dates.push(pk(`2026-12-0${d}T12:00`));
    const now = new Date("2026-12-03T15:00:00Z");
    expect(practiceStreak(dates, now).streakDays).toBe(14);
  });
});
