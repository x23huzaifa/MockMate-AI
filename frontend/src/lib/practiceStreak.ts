/**
 * Practice streak — text for the small streak badge and reminder banner.
 * Pure functions (no React, no network) so they are easy to test; the
 * component is client/src/components/PracticeStreak.tsx.
 */
import { api } from "./api";

export interface PracticeStreakData {
  streakDays: number;
  practicedToday: boolean;
  lastPracticeDate: string | null;
}

/** In-app reminder only (no email, no push). */
export const PRACTICE_REMINDER_TEXT = "Aaj ki 5-minute practice baaki hai";

/** "3-day practice streak", "1-day practice streak", or "" for no streak. */
export function streakLabel(days: number): string {
  if (!Number.isInteger(days) || days <= 0) return "";
  return `${days}-day practice streak`;
}

/** Show the reminder banner only when today has no finished interview yet. */
export function shouldShowReminder(data: PracticeStreakData | null): boolean {
  return !!data && !data.practicedToday;
}

/** Accept only a well-formed server reply; anything else → null (hide). */
export function parseStreak(body: unknown): PracticeStreakData | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.streakDays !== "number" || typeof b.practicedToday !== "boolean") return null;
  const last = typeof b.lastPracticeDate === "string" ? b.lastPracticeDate : null;
  return { streakDays: Math.max(0, Math.floor(b.streakDays)), practicedToday: b.practicedToday, lastPracticeDate: last };
}

/** GET /api/v1/practice-streak. Returns null on any error (the UI hides). */
export async function fetchPracticeStreak(): Promise<PracticeStreakData | null> {
  try {
    return parseStreak(await api<unknown>("/api/v1/practice-streak"));
  } catch {
    return null;
  }
}
