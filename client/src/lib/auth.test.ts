/**
 * Tests for the server error-code helper (Task 05, H-5).
 *
 * Pure helper only — no DOM, no network: apiErrorCode reads the `code`
 * the auth api() attaches to a thrown Error (e.g. EMAIL_NOT_VERIFIED
 * on login 403), so pages can branch on it.
 */
import { describe, expect, it } from "vitest";
import { apiErrorCode } from "./auth.js";

describe("apiErrorCode (Task 05, H-5)", () => {
  it("returns the code carried by the error", () => {
    const err = new Error(
      "Please verify your email address before signing in."
    ) as Error & { code?: string };
    err.code = "EMAIL_NOT_VERIFIED";
    expect(apiErrorCode(err)).toBe("EMAIL_NOT_VERIFIED");
  });

  it("returns null for a plain error with no code", () => {
    expect(apiErrorCode(new Error("Invalid email or password."))).toBeNull();
  });

  it("returns null for non-errors", () => {
    expect(apiErrorCode(null)).toBeNull();
    expect(apiErrorCode(undefined)).toBeNull();
    expect(apiErrorCode("EMAIL_NOT_VERIFIED")).toBeNull();
    expect(apiErrorCode({ code: 403 })).toBeNull();
  });
});
