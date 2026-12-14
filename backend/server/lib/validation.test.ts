/**
 * Tests for auth input validation (Task 08, C-3 / M-B10).
 *
 * Registration NEVER grants a role: a body that tries to set one is
 * rejected outright, so no client can mistake a stripped field for a
 * granted one. Email normalization is case-insensitive, so the same
 * account cannot be addressed (or rate-limited) under two spellings.
 */
import { describe, expect, it } from "vitest";
import {
  normalizeEmail,
  validateLoginInput,
  validateRegisterInput,
} from "./validation.js";

const GOOD_REGISTER = {
  name: "Test User",
  email: "user@example.com",
  password: "correct horse battery staple",
};

describe("validateRegisterInput — privilege fields (Task 08, C-3)", () => {
  it("accepts a normal registration body", () => {
    expect(validateRegisterInput(GOOD_REGISTER)).toBeNull();
  });

  it("rejects role: admin", () => {
    expect(
      validateRegisterInput({ ...GOOD_REGISTER, role: "admin" })
    ).toBe("Role cannot be set during registration.");
  });

  it("rejects role: user too — no role field is ever accepted", () => {
    expect(
      validateRegisterInput({ ...GOOD_REGISTER, role: "user" })
    ).toBe("Role cannot be set during registration.");
  });

  it("rejects isAdmin / admin / is_admin variants", () => {
    expect(
      validateRegisterInput({ ...GOOD_REGISTER, isAdmin: true })
    ).toBe("Role cannot be set during registration.");
    expect(
      validateRegisterInput({ ...GOOD_REGISTER, isAdmin: false })
    ).toBe("Role cannot be set during registration.");
    expect(
      validateRegisterInput({ ...GOOD_REGISTER, admin: true })
    ).toBe("Role cannot be set during registration.");
    expect(
      validateRegisterInput({ ...GOOD_REGISTER, is_admin: true })
    ).toBe("Role cannot be set during registration.");
  });

  it("still validates name, email, and password", () => {
    expect(validateRegisterInput({ ...GOOD_REGISTER, name: "A" })).toBe(
      "Name must be at least 2 characters long."
    );
    expect(validateRegisterInput({ ...GOOD_REGISTER, email: "nope" })).toBe(
      "Please enter a valid email address."
    );
    expect(validateRegisterInput({ ...GOOD_REGISTER, password: "short" })).toBe(
      "Password must be at least 8 characters long."
    );
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases, so capitalization cannot dodge limits or duplicates", () => {
    expect(normalizeEmail("  User@Example.COM ")).toBe("user@example.com");
    expect(normalizeEmail("USER@example.com")).toBe("user@example.com");
  });
});

describe("validateLoginInput", () => {
  it("accepts a well-formed login body", () => {
    expect(
      validateLoginInput({ email: "user@example.com", password: "anything" })
    ).toBeNull();
  });

  it("rejects malformed input (the route must not count these as attempts)", () => {
    expect(validateLoginInput({ email: "nope", password: "x" })).toBe(
      "Please enter a valid email address."
    );
    expect(validateLoginInput({ email: "user@example.com", password: "" })).toBe(
      "Password is required."
    );
    expect(validateLoginInput(null)).toBe("Invalid request body.");
  });
});
