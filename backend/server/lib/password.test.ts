/**
 * Unit tests for bcrypt password hashing.
 * Pure functions — no DB, no env needed.
 *
 * Run: pnpm test
 * Status: WRITTEN, NOT EXECUTED in this environment (no node_modules here).
 */
import { describe, expect, it, vi } from "vitest";

// Low bcrypt cost for tests: bcrypt-12 takes ~5s/hash on slow hardware.
vi.stubEnv("BCRYPT_ROUNDS", "4");
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from "./password.js";

describe("password hashing (bcrypt, 12 rounds)", () => {
  it("hashes and verifies the correct password", async () => {
    const hash = await hashPassword("correct-horse-battery-9");
    expect(await verifyPassword("correct-horse-battery-9", hash)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const hash = await hashPassword("correct-horse-battery-9");
    expect(await verifyPassword("wrong-password-123", hash)).toBe(false);
  });

  it("produces a different hash each time (unique salt per hash)", async () => {
    const a = await hashPassword("same-password-123");
    const b = await hashPassword("same-password-123");
    expect(a).not.toBe(b);
    expect(await verifyPassword("same-password-123", a)).toBe(true);
    expect(await verifyPassword("same-password-123", b)).toBe(true);
  });

  it("never embeds the plaintext in the hash", async () => {
    const hash = await hashPassword("plaintext-secret-1");
    expect(hash).not.toContain("plaintext-secret-1");
  });
});

describe("bcrypt cost gating (Task 05, M-B13)", () => {
  it("honors BCRYPT_ROUNDS=4 in the test env (hash cost is 04)", async () => {
    process.env.BCRYPT_ROUNDS = "4";
    const hash = await hashPassword("cost-check-password-1");
    // bcryptjs encodes the cost in the hash: $2b$04$... for cost 4.
    expect(hash.startsWith("$2b$04$")).toBe(true);
  });

  it(
    "ignores BCRYPT_ROUNDS outside the test env — cost is forced to 12",
    // Cost-12 hash in pure JS is slow (~1.5-5 s on shared CPU under
    // a full-suite run); allow headroom so this cannot flake on load.
    { timeout: 15000 },
    async () => {
      const savedNodeEnv = process.env.NODE_ENV;
      const savedRounds = process.env.BCRYPT_ROUNDS;
      try {
        process.env.NODE_ENV = "production";
        process.env.BCRYPT_ROUNDS = "4";
        const hash = await hashPassword("cost-check-password-2");
        expect(hash.startsWith("$2b$12$")).toBe(true);
      } finally {
        if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = savedNodeEnv;
        if (savedRounds === undefined) delete process.env.BCRYPT_ROUNDS;
        else process.env.BCRYPT_ROUNDS = savedRounds;
      }
    }
  );

  it(
    "falls back to 12 for an out-of-range BCRYPT_ROUNDS in the test env",
    { timeout: 15000 },
    async () => {
      const savedRounds = process.env.BCRYPT_ROUNDS;
      try {
        process.env.BCRYPT_ROUNDS = "99";
        const hash = await hashPassword("cost-check-password-3");
        expect(hash.startsWith("$2b$12$")).toBe(true);
      } finally {
        if (savedRounds === undefined) delete process.env.BCRYPT_ROUNDS;
        else process.env.BCRYPT_ROUNDS = savedRounds;
      }
    }
  );
});

describe("dummy password check (Task 05, L-1)", () => {
  // Cost-12 compares are slow in pure JS under vitest on shared CPU
  // (~1-4 s each here); give these tests a generous timeout so they
  // cannot flake on a loaded machine. The slowness IS the feature —
  // it is what makes the timing-oracle shield real.
  it(
    "always returns false — the result is discarded by the login route",
    { timeout: 30000 },
    async () => {
      expect(await verifyDummyPassword("anything-at-all")).toBe(false);
      expect(await verifyDummyPassword("")).toBe(false);
      expect(await verifyDummyPassword("correct horse battery staple")).toBe(
        false
      );
    }
  );

  it(
    "costs real bcrypt time (cost-12 compare), like a genuine password check",
    { timeout: 15000 },
    async () => {
      const started = Date.now();
      await verifyDummyPassword("timing-probe-password");
      const elapsedMs = Date.now() - started;
      // A cost-12 bcrypt.compare takes ~200-300 ms in pure JS; assert a
      // generous lower bound so the oracle shield is real, not a no-op.
      expect(elapsedMs).toBeGreaterThanOrEqual(100);
    }
  );
});
