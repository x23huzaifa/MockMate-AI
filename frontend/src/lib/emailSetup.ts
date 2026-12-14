/**
 * Small helpers for the "email is not set up" case (fix 2026-11-29).
 * When the server has no SMTP settings it prints reset / verify links in
 * its terminal and replies { emailConfigured: false }. Pages use these
 * helpers to show one clear note instead of "check your inbox".
 */

/** The note shown when the server has no email (SMTP) settings. */
export const EMAIL_NOT_SET_TEXT =
  "Email is not set up on this computer — the link was printed in the server terminal (local demo).";

/** Extra line so the note stays honest for an email with no account. */
export const EMAIL_NOT_SET_NO_ACCOUNT_TEXT =
  "If no account uses that email, nothing was printed.";

/** True only when the server said plainly that email is not configured. */
export function emailNotSet(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { emailConfigured?: unknown }).emailConfigured === false
  );
}
