/**
 * Tests for the email helpers (server/lib/email.ts, Task 05 H-5).
 *
 * Token helpers are pure and tested directly. isEmailConfigured /
 * sendMail read ENV at import time, so each case re-imports the
 * module with a fresh registry (vi.resetModules) after setting or
 * clearing the SMTP variables. The dummy DATABASE_URL / JWT_SECRET
 * come from vitest.setup.ts.
 *
 * Run: pnpm test
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RESET_TOKEN_TTL_MS,
  VERIFY_TOKEN_TTL_MS,
  generateEmailToken,
  hashToken,
  isTokenExpired,
} from "./email.js";

const SMTP_VARS = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"];

afterEach(() => {
  for (const v of SMTP_VARS) delete process.env[v];
  delete process.env.SMTP_PORT;
  vi.resetModules();
});

async function importEmailFresh() {
  return (await import("./email.js")) as typeof import("./email.js");
}

describe("hashToken", () => {
  it("is a deterministic 64-char SHA-256 hex digest", () => {
    const h1 = hashToken("some-token");
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("some-token")).toBe(h1);
    expect(hashToken("other-token")).not.toBe(h1);
  });

  it("never exposes the raw token (hash differs from the token)", () => {
    const token = "abc123-token-value";
    expect(hashToken(token)).not.toContain(token);
  });
});

describe("generateEmailToken", () => {
  it("returns a 32-byte base64url token and its hash", () => {
    const { token, tokenHash } = generateEmailToken();
    // 32 bytes → 43 base64url chars, no padding or URL-unsafe chars.
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenHash).toBe(hashToken(token));
  });

  it("generates a fresh token every time", () => {
    const a = generateEmailToken();
    const b = generateEmailToken();
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).not.toBe(b.tokenHash);
  });
});

describe("isTokenExpired", () => {
  it("is false before expiry and true at/after expiry", () => {
    const now = new Date("2026-11-17T12:00:00.000Z");
    expect(
      isTokenExpired(new Date("2026-11-17T13:00:00.000Z"), now)
    ).toBe(false);
    expect(
      isTokenExpired(new Date("2026-11-17T12:00:00.000Z"), now)
    ).toBe(true);
    expect(
      isTokenExpired(new Date("2026-11-17T11:59:59.000Z"), now)
    ).toBe(true);
  });

  it("accepts ISO strings as well as Dates", () => {
    expect(isTokenExpired("2999-01-01T00:00:00.000Z")).toBe(false);
    expect(isTokenExpired("2000-01-01T00:00:00.000Z")).toBe(true);
  });

  it("reset tokens live 1 hour, verification tokens 24 hours", () => {
    expect(RESET_TOKEN_TTL_MS).toBe(60 * 60 * 1000);
    expect(VERIFY_TOKEN_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe("isEmailConfigured / sendMail", () => {
  it("is false when any SMTP variable is missing", async () => {
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_USER = "user@example.com";
    process.env.SMTP_PASS = "secret";
    // SMTP_FROM missing on purpose.
    const mod = await importEmailFresh();
    expect(mod.isEmailConfigured()).toBe(false);
  });

  it("is false when SMTP is entirely unset", async () => {
    const mod = await importEmailFresh();
    expect(mod.isEmailConfigured()).toBe(false);
  });

  it("is true when all four SMTP variables are set", async () => {
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_USER = "user@example.com";
    process.env.SMTP_PASS = "secret";
    process.env.SMTP_FROM = "MockMate <noreply@example.com>";
    const mod = await importEmailFresh();
    expect(mod.isEmailConfigured()).toBe(true);
  });

  it("sendMail throws EmailNotConfiguredError when SMTP is unconfigured", async () => {
    const mod = await importEmailFresh();
    await expect(
      mod.sendMail("a@example.com", "subject", "body")
    ).rejects.toThrow(mod.EmailNotConfiguredError);
    await expect(
      mod.sendMail("a@example.com", "subject", "body")
    ).rejects.toThrow(/Email is not configured/);
  });
});
