/**
 * Unit tests for mapGeminiError (Task 05, L-6).
 *
 * The AIResponseError fallback branch must NEVER embed raw upstream
 * error text in the client-visible message: the old code interpolated
 * the SDK message, which could carry API internals into a response
 * the client displays. The raw text stays server-side only, under a
 * structured `upstreamError` log field.
 *
 * Run: pnpm test
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AIConfigError,
  AIQuotaExceededError,
  AIResponseError,
  mapGeminiError,
} from "./errors.js";

describe("mapGeminiError — fixed fallback message (Task 05, L-6)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns a fixed message that never contains the raw upstream text", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const upstream = new Error(
      "upstream secret detail: model exploded with key sk-12345"
    );
    const mapped = mapGeminiError(upstream);
    expect(mapped).toBeInstanceOf(AIResponseError);
    expect(mapped.message).toBe("Gemini request failed.");
    expect(mapped.message).not.toContain("sk-12345");
    expect(mapped.message).not.toContain("upstream secret detail");
    // ...but the raw text IS kept server-side, in the structured log.
    expect(spy).toHaveBeenCalled();
    const logged = spy.mock.calls
      .map((call) => String(call[1] ?? call[0]))
      .join("\n");
    expect(logged).toContain("upstream secret detail");
    expect(logged).toContain("upstreamError");
  });

  it("also fixes the message for non-Error throwables", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mapped = mapGeminiError("raw string failure with token abc-999");
    expect(mapped).toBeInstanceOf(AIResponseError);
    expect(mapped.message).toBe("Gemini request failed.");
    expect(mapped.message).not.toContain("abc-999");
  });

  it("quota / config / not-found branches are unchanged", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const quota = Object.assign(new Error("RESOURCE_EXHAUSTED"), {
      status: 429,
    });
    expect(mapGeminiError(quota)).toBeInstanceOf(AIQuotaExceededError);

    const badKey = Object.assign(new Error("API key not valid"), {
      status: 401,
    });
    expect(mapGeminiError(badKey)).toBeInstanceOf(AIConfigError);

    const notFound = Object.assign(new Error("models/x is not found"), {
      status: 404,
    });
    expect(mapGeminiError(notFound)).toBeInstanceOf(AIConfigError);
  });

  it("passes AIError instances through untouched", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const original = new AIResponseError("custom typed message");
    expect(mapGeminiError(original)).toBe(original);
  });
});
