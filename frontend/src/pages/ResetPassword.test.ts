/**
 * Tests for the reset-password client checks (Task 05, H-5).
 *
 * Pure helper only — no DOM, no network: validateResetPassword mirrors
 * the server password rules (≥ 8 chars, ≤ 72 UTF-8 bytes) plus the
 * confirmation match, before anything is submitted.
 */
import { describe, expect, it } from "vitest";
import { validateResetPassword } from "./ResetPassword.js";

describe("validateResetPassword (Task 05, H-5)", () => {
  it("accepts a matching password of 8+ chars", () => {
    expect(validateResetPassword("newpass123", "newpass123")).toBeNull();
  });

  it("rejects a password shorter than 8 chars", () => {
    expect(validateResetPassword("short", "short")).toBe(
      "Password must be at least 8 characters long."
    );
  });

  it("rejects mismatched confirmation", () => {
    expect(validateResetPassword("newpass123", "newpass124")).toBe(
      "Passwords do not match."
    );
  });

  it("rejects a password over 72 UTF-8 bytes (73 ASCII chars)", () => {
    const long = "a".repeat(73);
    expect(validateResetPassword(long, long)).toBe(
      "Password must be at most 72 bytes long."
    );
  });

  it("accepts exactly 72 bytes, and counts multi-byte chars as bytes", () => {
    expect(validateResetPassword("a".repeat(72), "a".repeat(72))).toBeNull();
    // "é" is 2 UTF-8 bytes: 37 of them are 74 bytes → too long.
    const accented = "é".repeat(37);
    expect(validateResetPassword(accented, accented)).toBe(
      "Password must be at most 72 bytes long."
    );
  });
});
