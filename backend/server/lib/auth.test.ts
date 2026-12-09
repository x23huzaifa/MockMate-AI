/**
 * Unit tests for jose HS256 session tokens.
 *
 * env.ts validates required variables AT IMPORT TIME, so the secrets below
 * must be set BEFORE the env-dependent modules load — hence the dynamic
 * import. These are throwaway test-only values, never production secrets.
 *
 * Run: pnpm test
 * Status: WRITTEN, NOT EXECUTED in this environment (no node_modules here).
 */
import { describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";

const TEST_SECRET = "test-jwt-secret-0123456789abcdef"; // 40 chars (min 32)
process.env.JWT_SECRET = TEST_SECRET;
process.env.DATABASE_URL = "mysql://test:test@localhost:3306/test_db";

// Top-level await: env vars above are assigned before this import evaluates.
const { signSession, verifySession } = await import("./auth.js");

describe("session tokens (jose HS256)", () => {
  it("sign/verify round-trips the payload", async () => {
    const token = await signSession({ userId: 42, role: "user" });
    expect(typeof token).toBe("string");
    expect(token.split(".")).toHaveLength(3); // header.payload.signature
    expect(await verifySession(token)).toEqual({
      userId: 42,
      role: "user",
      tokenVersion: 0,
    });
  });

  it("round-trips an explicit tokenVersion", async () => {
    const token = await signSession({
      userId: 42,
      role: "admin",
      tokenVersion: 7,
    });
    expect(await verifySession(token)).toEqual({
      userId: 42,
      role: "admin",
      tokenVersion: 7,
    });
  });

  it("treats a pre-migration token without a tokenVersion claim as version 0", async () => {
    const legacy = await new SignJWT({ userId: 7, role: "user" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(TEST_SECRET));
    expect(await verifySession(legacy)).toEqual({
      userId: 7,
      role: "user",
      tokenVersion: 0,
    });
  });

  it("rejects a non-integer tokenVersion claim", async () => {
    const bad = await new SignJWT({
      userId: 7,
      role: "user",
      tokenVersion: "admin",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(TEST_SECRET));
    expect(await verifySession(bad)).toBeNull();
  });

  it("rejects a tampered token", async () => {
    const token = await signSession({ userId: 42, role: "user" });
    // Flip a character in the middle of the token: the last base64url
    // character's low bits are padding and flipping it may not change
    // the decoded signature, so tampering there is not a real test.
    const mid = Math.floor(token.length / 2);
    const tampered =
      token.slice(0, mid) +
      (token[mid] === "a" ? "b" : "a") +
      token.slice(mid + 1);
    expect(await verifySession(tampered)).toBeNull();
  });

  it("rejects an expired token", async () => {
    const expired = await new SignJWT({ userId: 7, role: "user" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime(Math.floor(Date.now() / 1000) - 10) // 10s ago
      .sign(new TextEncoder().encode(TEST_SECRET));
    expect(await verifySession(expired)).toBeNull();
  });

  it("rejects a token signed with a different secret", async () => {
    const foreign = await new SignJWT({ userId: 7, role: "user" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("a-different-32-char-secret-000000"));
    expect(await verifySession(foreign)).toBeNull();
  });

  it("rejects garbage input without throwing", async () => {
    expect(await verifySession("not-a-token")).toBeNull();
    expect(await verifySession("")).toBeNull();
  });
});

describe("session cookie options (Task 08, M-B7)", () => {
  it("logout clearing matches creation on every attribute except maxAge", async () => {
    const { sessionCookieOptions, sessionCookieClearOptions } = await import(
      "./auth.js"
    );
    const created = sessionCookieOptions();
    const cleared = sessionCookieClearOptions();
    expect(cleared.httpOnly).toBe(created.httpOnly);
    expect(cleared.sameSite).toBe(created.sameSite);
    expect(cleared.secure).toBe(created.secure);
    expect(cleared.path).toBe(created.path);
    expect("maxAge" in cleared).toBe(false);
    expect(created.maxAge).toBeGreaterThan(0);
  });
});

describe("secure cookie flag (Task 05, M-B8)", () => {
  it("defaults to secure=false outside production (test env, SECURE_COOKIES unset)", async () => {
    const { sessionCookieOptions } = await import("./auth.js");
    // Vitest runs with NODE_ENV=test and the suite sets no
    // SECURE_COOKIES, so the unset default (false outside production)
    // applies — local dev over plain HTTP keeps working.
    expect(sessionCookieOptions().secure).toBe(false);
  });

  it("SECURE_COOKIES=true sets Secure even outside production", async () => {
    const saved = process.env.SECURE_COOKIES;
    try {
      process.env.SECURE_COOKIES = "true";
      vi.resetModules();
      const fresh = await import("./auth.js");
      expect(fresh.sessionCookieOptions().secure).toBe(true);
      expect(fresh.sessionCookieClearOptions().secure).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.SECURE_COOKIES;
      else process.env.SECURE_COOKIES = saved;
      vi.resetModules();
    }
  });

  it("SECURE_COOKIES=false is honored even in production (explicit opt-out)", async () => {
    const savedSecure = process.env.SECURE_COOKIES;
    const savedNodeEnv = process.env.NODE_ENV;
    try {
      process.env.SECURE_COOKIES = "false";
      process.env.NODE_ENV = "production";
      vi.resetModules();
      const fresh = await import("./auth.js");
      expect(fresh.sessionCookieOptions().secure).toBe(false);
    } finally {
      if (savedSecure === undefined) delete process.env.SECURE_COOKIES;
      else process.env.SECURE_COOKIES = savedSecure;
      if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = savedNodeEnv;
      vi.resetModules();
    }
  });
});
