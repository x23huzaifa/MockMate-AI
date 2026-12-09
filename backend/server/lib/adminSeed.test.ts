/**
 * Tests for out-of-band admin provisioning (Task 08, C-3 — Option A).
 *
 * The pure logic is tested with fake deps (no DB, no env). The CLI
 * script (scripts/seed-admin.ts) wires the real Drizzle calls; its
 * behaviour is verified manually on the PC (see the Task 08 report).
 *
 * Security properties asserted here:
 * - a registration-style input with a weak password is rejected;
 * - an existing admin is never duplicated or re-hashed;
 * - promotion never touches the existing password hash;
 * - the result never contains a password or a hash.
 */
import { describe, expect, it, vi } from "vitest";
import {
  seedAdminAccount,
  validateSeedAdminInput,
  type SeedAdminDeps,
  type SeedAdminUser,
} from "./adminSeed.js";

function fakeDeps(
  users: Array<SeedAdminUser & { email: string }> = [],
  opts: { emailConfigured?: boolean } = {}
): {
  deps: SeedAdminDeps;
  calls: { created: Array<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: Date }>; promoted: number[]; hashed: string[] };
} {
  const calls = {
    created: [] as Array<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: Date }>,
    promoted: [] as number[],
    hashed: [] as string[],
  };
  const deps: SeedAdminDeps = {
    findByEmail: async (email) =>
      users.find((u) => u.email === email) ?? null,
    createUser: async (input) => {
      calls.created.push(input);
      return 42;
    },
    promoteToAdmin: async (userId) => {
      calls.promoted.push(userId);
    },
    hashPassword: async (password) => {
      calls.hashed.push(password);
      return `hashed:${password}`;
    },
    isEmailConfigured: () => opts.emailConfigured ?? true,
  };
  return { deps, calls };
}

describe("validateSeedAdminInput", () => {
  it("accepts a valid admin input", () => {
    expect(
      validateSeedAdminInput({
        email: "admin@example.com",
        name: "Admin",
        password: "correct horse battery staple",
      })
    ).toBeNull();
  });

  it("rejects a bad email, short name, or short password", () => {
    expect(
      validateSeedAdminInput({ email: "nope", name: "Admin", password: "longenoughpassword" })
    ).not.toBeNull();
    expect(
      validateSeedAdminInput({ email: "a@b.co", name: "A", password: "longenoughpassword" })
    ).not.toBeNull();
    expect(
      validateSeedAdminInput({ email: "a@b.co", name: "Admin", password: "short" })
    ).not.toBeNull();
  });
});

describe("seedAdminAccount", () => {
  it("creates a new admin and hashes the password exactly once", async () => {
    const { deps, calls } = fakeDeps();
    const result = await seedAdminAccount(deps, {
      email: "Admin@Example.com",
      name: "Admin",
      password: "correct horse battery staple",
    });
    expect(result).toEqual({ action: "created", userId: 42, email: "admin@example.com" });
    expect(calls.hashed).toEqual(["correct horse battery staple"]);
    expect(calls.created).toHaveLength(1);
    expect(calls.created[0].email).toBe("admin@example.com");
    expect(calls.created[0].passwordHash).toBe("hashed:correct horse battery staple");
    expect(calls.promoted).toEqual([]);
    // No secret ever appears in the result.
    expect(JSON.stringify(result)).not.toContain("correct horse");
    expect(JSON.stringify(result)).not.toContain("hashed:");
  });

  it("promotes an existing ordinary user and does not re-hash their password", async () => {
    const existing: SeedAdminUser = { id: 7, role: "user", tokenVersion: 0 };
    const users = [{ ...existing, email: "user@example.com" }];
    const { deps, calls } = fakeDeps(users);
    const result = await seedAdminAccount(deps, {
      email: "user@example.com",
      name: "User",
      password: "a-different-password-123",
    });
    expect(result).toEqual({ action: "promoted", userId: 7, email: "user@example.com" });
    expect(calls.promoted).toEqual([7]);
    expect(calls.hashed).toEqual([]);
    expect(calls.created).toEqual([]);
  });

  it("reports an existing admin and changes nothing (idempotent)", async () => {
    const users = [{ id: 3, role: "admin", tokenVersion: 2, email: "admin@example.com" }];
    const { deps, calls } = fakeDeps(users);
    const result = await seedAdminAccount(deps, {
      email: "admin@example.com",
      name: "Admin",
      password: "whatever-password-123",
    });
    expect(result).toEqual({ action: "already-admin", userId: 3, email: "admin@example.com" });
    expect(calls.created).toEqual([]);
    expect(calls.promoted).toEqual([]);
    expect(calls.hashed).toEqual([]);
  });

  it("normalizes the email before lookup, so case cannot duplicate an account", async () => {
    const users = [{ id: 5, role: "admin", tokenVersion: 0, email: "admin@example.com" }];
    const { deps } = fakeDeps(users);
    const result = await seedAdminAccount(deps, {
      email: "ADMIN@Example.COM",
      name: "Admin",
      password: "whatever-password-123",
    });
    expect(result.action).toBe("already-admin");
    expect(result.userId).toBe(5);
  });

  it("rejects invalid input without touching the database", async () => {
    const findByEmail = vi.fn(async () => null);
    const { deps, calls } = fakeDeps();
    const depsWithSpy: SeedAdminDeps = { ...deps, findByEmail };
    await expect(
      seedAdminAccount(depsWithSpy, { email: "bad", name: "A", password: "x" })
    ).rejects.toThrow();
    expect(findByEmail).not.toHaveBeenCalled();
    expect(calls.created).toEqual([]);
  });

  it("E-10 (option a): marks the created admin verified when SMTP is unconfigured", async () => {
    const { deps, calls } = fakeDeps([], { emailConfigured: false });
    const result = await seedAdminAccount(deps, {
      email: "admin@example.com",
      name: "Admin",
      password: "correct horse battery staple",
    });
    expect(result.action).toBe("created");
    expect(calls.created).toHaveLength(1);
    expect(calls.created[0].emailVerifiedAt).toBeInstanceOf(Date);
  });

  it("E-10 (option a): leaves the created admin unverified when SMTP is configured", async () => {
    const { deps, calls } = fakeDeps([], { emailConfigured: true });
    const result = await seedAdminAccount(deps, {
      email: "admin@example.com",
      name: "Admin",
      password: "correct horse battery staple",
    });
    expect(result.action).toBe("created");
    expect(calls.created).toHaveLength(1);
    expect(calls.created[0].emailVerifiedAt).toBeUndefined();
  });
});
