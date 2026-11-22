/**
 * Tests for the query-string helpers (Task 05, H-5).
 *
 * Pure helper only — no DOM, no network: readQueryParam runs on a
 * location.search string before any token is submitted.
 */
import { describe, expect, it } from "vitest";
import { readQueryParam } from "./query.js";

describe("readQueryParam (Task 05, H-5)", () => {
  it("returns the token value from a plain query string", () => {
    expect(readQueryParam("?token=abc123", "token")).toBe("abc123");
  });

  it("finds the param among others and decodes it", () => {
    expect(readQueryParam("?next=%2Flogin&token=a%2Bb", "token")).toBe(
      "a+b"
    );
  });

  it("returns null when the param is absent", () => {
    expect(readQueryParam("?next=/login", "token")).toBeNull();
    expect(readQueryParam("", "token")).toBeNull();
  });

  it("returns null when the param is present but empty", () => {
    expect(readQueryParam("?token=", "token")).toBeNull();
  });
});
