/**
 * URL query-string helpers for the token pages (VerifyEmail,
 * ResetPassword — Task 05, H-5).
 *
 * Pure — no DOM, no network — so they are unit-testable in isolation.
 * `search` is a location.search string (e.g. "?token=abc&next=/login").
 */

/** The value of one query param, or null when absent or empty. */
export function readQueryParam(search: string, name: string): string | null {
  const value = new URLSearchParams(search).get(name);
  return value !== null && value.length > 0 ? value : null;
}
