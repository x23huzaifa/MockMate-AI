/**
 * Unit tests for the SECURE_COOKIES env parsing (Task 05, M-B8).
 *
 * parseSecureCookies is a pure function: the value and NODE_ENV are
 * passed in, so no server boot is needed. vitest.setup.ts provides the
 * dummy DATABASE_URL / JWT_SECRET that env.ts requires at import time.
 *
 * Run: pnpm test
 */
import { describe, expect, it } from "vitest";
import { ENV, parseSecureCookies } from "./env.js";

describe("parseSecureCookies", () => {
  it("defaults to true in production, false otherwise", () => {
    expect(parseSecureCookies(undefined, "production")).toBe(true);
    expect(parseSecureCookies(undefined, "development")).toBe(false);
    expect(parseSecureCookies(undefined, "test")).toBe(false);
    expect(parseSecureCookies("", "production")).toBe(true);
    expect(parseSecureCookies("   ", "development")).toBe(false);
  });

  it("accepts explicit true/false in any case, with whitespace", () => {
    expect(parseSecureCookies("true", "development")).toBe(true);
    expect(parseSecureCookies("TRUE", "development")).toBe(true);
    expect(parseSecureCookies("  True  ", "development")).toBe(true);
    expect(parseSecureCookies("false", "production")).toBe(false);
    expect(parseSecureCookies("FALSE", "production")).toBe(false);
    expect(parseSecureCookies("  false ", "production")).toBe(false);
  });

  it("fails startup on anything that is not true/false", () => {
    expect(() => parseSecureCookies("yes", "development")).toThrow(
      /Invalid SECURE_COOKIES/
    );
    expect(() => parseSecureCookies("1", "development")).toThrow(
      /Invalid SECURE_COOKIES/
    );
    expect(() => parseSecureCookies("0", "production")).toThrow(
      /Invalid SECURE_COOKIES/
    );
    expect(() => parseSecureCookies("enabled", "production")).toThrow(
      /Invalid SECURE_COOKIES/
    );
  });
});

describe("ENV.SECURE_COOKIES default", () => {
  it("is false in the test env (NODE_ENV=test, SECURE_COOKIES unset)", () => {
    // The suite runs with NODE_ENV=test and sets no SECURE_COOKIES,
    // so the unset default (false outside production) applies here.
    expect(process.env.SECURE_COOKIES).toBeUndefined();
    expect(ENV.SECURE_COOKIES).toBe(false);
  });
});
