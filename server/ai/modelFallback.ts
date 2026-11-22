/**
 * Automatic Gemini model fallback (fix 2026-11-22).
 *
 * Why: on the laptop, gemini-3.8-flash answered 503 "This model is
 * currently experiencing high demand". Free-tier models get busy at peak
 * hours, so one busy model must not break the interview. When a model is
 * busy (503 / UNAVAILABLE / overloaded / 500) or times out, the SAME
 * request is tried once on the next model in a short list.
 *
 * Not retried: a bad API key (401/403) or quota used up (429) — another
 * model cannot fix those, so the real reason is shown straight away.
 *
 * Simple rule to explain in a viva: "try the configured model; if Google
 * says it is busy, try the next free model; stop after the list ends."
 */
import { DEFAULT_GEMINI_MODEL } from "./config.js";

/** Free-tier models tried after the configured one, in order. */
export const FALLBACK_GEMINI_MODELS = [
  "gemini-flash-latest",
  "gemini-3.1-flash-lite",
] as const;

/** Configured model first, then the fallbacks, without duplicates. */
export function modelChain(configured: string | null | undefined): string[] {
  const first = (configured ?? "").trim() || DEFAULT_GEMINI_MODEL;
  const out: string[] = [];
  for (const m of [first, ...FALLBACK_GEMINI_MODELS]) {
    if (!out.includes(m)) out.push(m);
  }
  return out;
}

function statusOf(err: unknown): number | null {
  if (typeof err === "object" && err !== null) {
    const e = err as { status?: unknown; code?: unknown };
    if (typeof e.status === "number") return e.status;
    if (typeof e.code === "number") return e.code;
  }
  return null;
}

/**
 * True when trying another model can help: the model is busy, missing
 * for this key, or did not answer in time.
 */
export function isRetryableModelError(err: unknown): boolean {
  const status = statusOf(err);
  if (status === 401 || status === 403 || status === 429) return false;
  if (status === 404 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes("api key") ||
    msg.includes("api_key_invalid") ||
    msg.includes("permission_denied") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota")
  ) {
    return false;
  }
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("high demand") ||
    msg.includes("timed out") ||
    msg.includes("not found") ||
    msg.includes("not_found") ||
    msg.includes("internal")
  );
}

/**
 * Run `attempt(model)` on each model of the chain until one succeeds.
 * Non-retryable errors and the last error are re-thrown unchanged.
 * `canRetry` lets streaming callers stop once text was already sent.
 */
export async function withModelFallback<T>(
  models: string[],
  attempt: (model: string) => Promise<T>,
  canRetry: () => boolean = () => true
): Promise<T> {
  let lastErr: unknown = new Error("No Gemini model configured.");
  for (let i = 0; i < models.length; i++) {
    try {
      return await attempt(models[i]);
    } catch (err) {
      lastErr = err;
      const more = i < models.length - 1;
      if (!more || !canRetry() || !isRetryableModelError(err)) throw err;
      const name = err instanceof Error ? err.name : "Error";
      console.warn(
        `[ai] ${models[i]} unavailable (${name}${statusOf(err) ? ` ${statusOf(err)}` : ""}) — trying ${models[i + 1]}`
      );
    }
  }
  throw lastErr;
}
