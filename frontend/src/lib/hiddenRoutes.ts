/**
 * Routes removed by the 2026-11-21 strip-down. The user asked for every
 * extra removed: after login the app is only Upload CV / Start
 * interview → live interview → Jobs / Skill gap / CV Builder. /profile
 * came back as the profile dashboard on 2026-12-15 (login lands there;
 * /dashboard redirects to it in App.tsx). /history, /practice and
 * /resume came back as real pages on 2026-12-20. These other old
 * paths only redirect now, so old bookmarks keep working. Their page
 * files were deleted in the clean release (2026-11-22); the backend
 * APIs are kept.
 */
/** Old app pages — redirect to the live interview. */
export const HIDDEN_APP_PATHS = [
  "/chat",
  "/cvs",
  "/jobs",
  "/interview/*",
  // Only the OLD settings sub-pages: /settings itself is the new
  // Settings page (change password / delete account, 2026-11-29).
  "/settings/languages",
  "/settings/communication",
  "/progress",
  "/skill-gap",
  "/skills-agent",
  "/resume-tailoring",
  "/english-practice",
] as const;

/**
 * Public pages removed from the site — redirect to the landing page.
 * /logo-concepts was a dev leftover (a gallery of 8 draft logos). The
 * Features / How it works / About / Contact pages are kept and were
 * rewritten to describe only the new flow.
 */
export const HIDDEN_PUBLIC_PATHS = ["/logo-concepts"] as const;

/** Where a hidden path now sends the visitor, or null if it is not hidden. */
export function hiddenRouteTarget(pathname: string): "/live-interview" | "/" | null {
  const matches = (pattern: string) =>
    pattern.endsWith("/*")
      ? pathname === pattern.slice(0, -2) || pathname.startsWith(pattern.slice(0, -1))
      : pathname === pattern;
  if (HIDDEN_APP_PATHS.some(matches)) return "/live-interview";
  if (HIDDEN_PUBLIC_PATHS.some(matches)) return "/";
  return null;
}
