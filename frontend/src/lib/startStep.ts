/**
 * Clickable "Three steps" on the landing page (2026-11-29).
 *
 *   01 Upload your CV      → /live-interview?step=upload (file picker)
 *   02 Talk to Sara        → /live-interview?step=talk   (starts the call
 *                            with the saved CV; no CV → upload first)
 *   03 See what to do next → /live-interview?step=next   (jobs + skill gap
 *                            from the saved CV alone; no CV → upload first)
 *
 * Signed-out visitors go to /login?next=<that path> and come back after
 * signing in. `safeNext` only ever returns an in-app path, so a crafted
 * ?next= link can never send someone to another site.
 */

export type StartStep = "upload" | "talk" | "next";

export const INTERVIEW_PATH = "/live-interview";

/** After login the user lands on the dashboard home (2026-12-20). */
export const DASHBOARD_PATH = "/dashboard";
/** My Profile page (drawer → My Profile). */
export const PROFILE_PATH = "/profile";

export function parseStartStep(raw: string | null | undefined): StartStep | null {
  return raw === "upload" || raw === "talk" || raw === "next" ? raw : null;
}

export function stepPath(step: StartStep): string {
  return `${INTERVIEW_PATH}?step=${step}`;
}

/** Where a landing-page step should link to, signed in or not. */
export function stepHref(step: StartStep, signedIn: boolean): string {
  return signedIn ? stepPath(step) : `/login?next=${encodeURIComponent(stepPath(step))}`;
}

export const CV_BUILDER_PATH = "/cv-builder";

/** Front-page "CV Builder" button: signed-out visitors sign in first, then come back. */
export function cvBuilderHref(signedIn: boolean): string {
  return signedIn ? CV_BUILDER_PATH : `/login?next=${encodeURIComponent(CV_BUILDER_PATH)}`;
}

/**
 * A same-site path from ?next=, or the dashboard home (the default
 * landing spot after login). Rejects absolute URLs, protocol-relative
 * "//host" and backslash tricks.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return DASHBOARD_PATH;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return DASHBOARD_PATH;
  if (/[\u0000-\u001f]/.test(raw)) return DASHBOARD_PATH;
  return raw;
}

/** What the interview page does for a step, given whether a ready CV exists. */
export type StepAction = "pick-file" | "start-call" | "show-cv-insights" | "ask-upload";

export function stepAction(step: StartStep, hasReadyCv: boolean): StepAction {
  if (step === "upload") return "pick-file";
  if (!hasReadyCv) return "ask-upload";
  return step === "talk" ? "start-call" : "show-cv-insights";
}
