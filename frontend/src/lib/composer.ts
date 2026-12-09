/**
 * Rules for the chat box at the bottom of the interview (2026-11-29).
 * Pure functions, so they are easy to test: which key sends, how tall the
 * box grows, and when to show the "characters left" counter.
 */

export type ComposerKeyAction = "send" | "newline" | "none";

/**
 * Enter sends, Shift+Enter makes a new line. While an input method is
 * still composing a word (Urdu / other keyboards), Enter only finishes the
 * word — it must not send.
 */
export function composerKeyAction(e: { key: string; shiftKey: boolean; isComposing?: boolean }): ComposerKeyAction {
  if (e.key !== "Enter") return "none";
  if (e.isComposing) return "none";
  return e.shiftKey ? "newline" : "send";
}

/** The box grows from 1 to 5 lines, then scrolls. */
export const COMPOSER_MAX_ROWS = 5;

/** How many rows to show for this text (counts typed line breaks). */
export function composerRows(text: string): number {
  const lines = text.split("\n").length;
  return Math.max(1, Math.min(COMPOSER_MAX_ROWS, lines));
}

/** "120 left" once he has used 80% of the limit; null before that. */
export function counterText(length: number, max: number): string | null {
  if (max <= 0 || length < max * 0.8) return null;
  return `${Math.max(0, max - length)} left`;
}

/** Can the send button be pressed? Only with real text. */
export function canSend(text: string): boolean {
  return text.trim().length > 0;
}
