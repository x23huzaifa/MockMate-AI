/**
 * Shared API helper for the SPA (Task 05, M-B18) — the SINGLE fetch
 * helper. `lib/auth.tsx`, `pages/Contact.tsx` and `pages/Cvs.tsx` used
 * to each re-implement it; they all call this now.
 *
 * Conventions:
 * - Cookies are httpOnly, so every request uses credentials: "include".
 *   `init` is spread BEFORE the defaults, so a caller can never
 *   silently drop the credentials or the JSON Content-Type.
 * - FormData bodies get no Content-Type (the browser sets the
 *   multipart boundary); every other body gets application/json.
 * - Every request carries a 30 s timeout via AbortSignal.timeout. A
 *   caller-supplied signal (e.g. Chat's Stop button) is combined with
 *   it via AbortSignal.any, so caller cancellation still wins instantly.
 * - Server errors arrive as { error: "<message>", code?: "<CODE>" }
 *   and are surfaced as-is on the thrown Error (message + .code +
 *   .status), so pages can branch on e.g. EMAIL_NOT_VERIFIED.
 * - A 401 notifies the registered unauthorized listeners (auth.tsx
 *   clears the session, so an expired session mid-use bounces to
 *   /login instead of surfacing a bare error string).
 */

export const API_TIMEOUT_MS = 30_000;

export function apiErrorMessage(body: unknown, status: number): string {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof (body as { error: unknown }).error === "string"
  ) {
    return (body as { error: string }).error;
  }
  return `Request failed (HTTP ${status}).`;
}

/**
 * The server error code attached to an error thrown by `api`
 * ("EMAIL_NOT_VERIFIED", …), or null when the error carries none.
 * Pure — safe to unit-test without DOM or network.
 */
export function apiErrorCode(err: unknown): string | null {
  if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as { code: unknown }).code === "string"
  ) {
    return (err as { code: string }).code;
  }
  return null;
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/**
 * Register a callback for 401 responses (session expired mid-use).
 * Returns an unsubscribe function. Auth.tsx registers a listener
 * that clears the user, so ProtectedRoute bounces to /login.
 */
export function onUnauthorized(fn: UnauthorizedListener): () => void {
  unauthorizedListeners.add(fn);
  return () => {
    unauthorizedListeners.delete(fn);
  };
}

/**
 * `opts.timeoutMs` overrides the 30 s default for the few calls that are
 * slow by design (the end-of-interview analysis, fix 2026-11-29).
 */
export async function api<T>(
  path: string,
  init?: RequestInit,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  const isFormData =
    typeof FormData !== "undefined" && init?.body instanceof FormData;
  const timeoutSignal = AbortSignal.timeout(opts.timeoutMs ?? API_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;
  const { headers: initHeaders, signal: _ignored, ...restInit } = init ?? {};
  const res = await fetch(path, {
    ...restInit,
    credentials: "include",
    headers: isFormData
      ? { ...initHeaders }
      : { "Content-Type": "application/json", ...initHeaders },
    signal,
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const err = new Error(apiErrorMessage(body, res.status)) as Error & {
      code?: string;
      status?: number;
    };
    err.status = res.status;
    if (
      typeof body === "object" &&
      body !== null &&
      "code" in body &&
      typeof (body as { code: unknown }).code === "string"
    ) {
      err.code = (body as { code: string }).code;
    }
    if (res.status === 401) {
      for (const fn of unauthorizedListeners) {
        try {
          fn();
        } catch {
          /* a listener must never break the error path */
        }
      }
    }
    throw err;
  }
  return body as T;
}

export const LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "ur", label: "Urdu" },
  { value: "roman-ur", label: "Roman Urdu" },
] as const;

export function languageLabel(value: string): string {
  return (
    LANGUAGE_OPTIONS.find((o) => o.value === value)?.label ?? value
  );
}

export const STATUS_LABELS: Record<string, string> = {
  created: "Not started",
  asking: "Starting…",
  awaiting_answer: "In progress",
  evaluating: "Evaluating…",
  completed: "Completed",
  paused: "Paused",
  interrupted: "Interrupted",
  failed: "Failed",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
