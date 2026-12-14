/**
 * Daily practice streak — pure logic (no DB, no network).
 *
 * Given the times the user FINISHED an interview, count how many calendar
 * days in a row (in Pakistan time by default) they practised, counting back
 * from today — or from yesterday when today has no practice yet, so the
 * streak stays "alive" until the day is over.
 */

export interface PracticeStreak {
  /** Consecutive days with at least one finished interview. */
  streakDays: number;
  /** True when at least one interview was finished today. */
  practicedToday: boolean;
  /** Last practice day as "YYYY-MM-DD" (in the time zone), or null. */
  lastPracticeDate: string | null;
}

export const DEFAULT_STREAK_TIME_ZONE = "Asia/Karachi";

/**
 * The calendar day of a moment in a time zone, as "YYYY-MM-DD".
 * Example: 2026-11-28T20:30Z is already 2026-11-29 in Asia/Karachi (UTC+5).
 */
export function dayKey(date: Date, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** The day before a "YYYY-MM-DD" key (plain calendar maths, no time zone). */
export function previousDayKey(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  return prev.toISOString().slice(0, 10);
}

/**
 * Count the streak. Invalid dates are ignored, and dates after "now"
 * (a wrong clock) are ignored too, so they can never inflate the streak.
 */
export function practiceStreak(
  finishedDates: Date[],
  now: Date,
  timeZone: string = DEFAULT_STREAK_TIME_ZONE
): PracticeStreak {
  const today = dayKey(now, timeZone);

  // One entry per practised day (several interviews on one day count once).
  const days = new Set<string>();
  for (const d of finishedDates) {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) continue;
    const key = dayKey(d, timeZone);
    if (key <= today) days.add(key); // "YYYY-MM-DD" strings sort like dates
  }

  let lastPracticeDate: string | null = null;
  for (const key of days) {
    if (lastPracticeDate === null || key > lastPracticeDate) lastPracticeDate = key;
  }

  const practicedToday = days.has(today);
  // Start from today, or from yesterday if today is not done yet.
  let cursor = practicedToday ? today : previousDayKey(today);
  let streakDays = 0;
  while (days.has(cursor)) {
    streakDays++;
    cursor = previousDayKey(cursor);
  }

  return { streakDays, practicedToday, lastPracticeDate };
}
