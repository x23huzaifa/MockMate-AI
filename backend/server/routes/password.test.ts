/**
 * Tests for the password/profile routes (server/routes/password.ts) —
 * Task 05 H-5.
 *
 * Same fakes as auth.test.ts: in-memory DB (fakeDbHelper.ts), requireAuth
 * test double, SMTP-dependent email functions mocked (real token
 * helpers still run). What IS real: the routers, token hashing/expiry,
 * bcrypt password checks, tokenVersion bumping, jose session signing,
 * and the rate limiter (reset in beforeEach).
 *
 * Run: pnpm test
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../drizzle/db.js", async () => {
  const { createFakeDb } = await import("./fakeDbHelper.js");
  return createFakeDb();
});

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const u = req.__testUser;
    if (!u) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.user = u;
    next();
  },
}));

const mockSendMail = vi.fn(async (..._args: unknown[]): Promise<void> => {});
const mockIsEmailConfigured = vi.fn((..._args: unknown[]): boolean => true);
vi.mock("../lib/email.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  return {
    ...orig,
    isEmailConfigured: (...args: unknown[]) =>
      mockIsEmailConfigured(...args),
    sendMail: (...args: unknown[]) => mockSendMail(...args),
  };
});

import router from "./password.js";
import { hashToken } from "../lib/email.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { verifySession } from "../lib/auth.js";
import { authLimiter } from "../lib/rateLimit.js";
import type { FakeStore } from "./fakeDbHelper.js";

async function store(): Promise<FakeStore> {
  const mod = (await import("../../drizzle/db.js")) as unknown as {
    __testStore: FakeStore;
  };
  return mod.__testStore;
}

function req(
  method: string,
  url: string,
  opts: { user?: any; body?: any } = {}
): any {
  return {
    method,
    url,
    params: {},
    query: {},
    body: opts.body,
    cookies: {},
    headers: {},
    ip: "127.0.0.1",
    protocol: "http",
    get: (_h: string) => "localhost:3100",
    __testUser: opts.user,
  };
}

function res(): any {
  const r: any = {
    statusCode: 200,
    body: null as any,
    headers: {} as Record<string, string>,
    cookies: {} as Record<string, string>,
    clearedCookies: [] as string[],
    status(c: number) {
      r.statusCode = c;
      return r;
    },
    json(o: any) {
      r.body = o;
      return r;
    },
    set(k: string, v: string) {
      r.headers[k] = v;
      return r;
    },
    cookie(name: string, value: string) {
      r.cookies[name] = value;
      return r;
    },
    clearCookie(name: string) {
      r.clearedCookies.push(name);
      return r;
    },
  };
  return r;
}

type RouterWithHandle = {
  handle: (
    req: unknown,
    res: unknown,
    next: (err?: unknown) => void
  ) => void;
};

function call(method: string, url: string, opts: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const r = res();
    const originalJson = r.json.bind(r);
    r.json = (o: any) => {
      originalJson(o);
      resolve(r);
      return r;
    };
    (router as unknown as RouterWithHandle).handle(
      req(method, url, opts),
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

beforeEach(async () => {
  const s = await store();
  s.users.length = 0;
  s.tokens.length = 0;
  s.auditLogs.length = 0;
  s.nextUserId = 1;
  s.nextTokenId = 1;
  s.nextAuditId = 1;
  authLimiter.reset();
  mockSendMail.mockClear();
  mockIsEmailConfigured.mockReturnValue(true);
});

async function seedUser(
  overrides: Record<string, any> = {}
): Promise<any> {
  const s = await store();
  const user = {
    id: s.nextUserId,
    name: "Test User",
    email: "test@example.com",
    passwordHash: await hashPassword("correct-horse"),
    role: "user",
    tokenVersion: 0,
    emailVerifiedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
  s.users.push(user);
  s.nextUserId += 1;
  return user;
}

function seedToken(
  s: FakeStore,
  userId: number,
  rawToken: string,
  purpose: "password_reset" | "email_verification",
  expiresAt: Date
): void {
  s.tokens.push({
    id: s.nextTokenId++,
    userId,
    tokenHash: hashToken(rawToken),
    purpose,
    expiresAt,
    createdAt: new Date(),
  });
}

describe("POST /forgot-password", () => {
  it("without SMTP answers 200 with emailConfigured: false and sends nothing (fix 2026-11-29)", async () => {
    mockIsEmailConfigured.mockReturnValue(false);
    await seedUser();
    const r = await call("POST", "/forgot-password", {
      body: { email: "test@example.com" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.emailConfigured).toBe(false);
    expect(r.body.message).toMatch(/printed in the server terminal/);
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("sends a reset link for an existing account, generic message", async () => {
    await seedUser();
    const r = await call("POST", "/forgot-password", {
      body: { email: "test@example.com" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.message).toMatch(/reset link has been sent/);
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail.mock.calls[0][0]).toBe("test@example.com");
    expect(String(mockSendMail.mock.calls[0][2])).toMatch(
      /\/reset-password\?token=/
    );
    const s = await store();
    expect(s.tokens).toHaveLength(1);
    expect(s.tokens[0].purpose).toBe("password_reset");
    expect(s.tokens[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns the SAME 200 for an unknown email, sends nothing", async () => {
    const r = await call("POST", "/forgot-password", {
      body: { email: "ghost@example.com" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.message).toMatch(/reset link has been sent/);
    expect(mockSendMail).not.toHaveBeenCalled();
    const s = await store();
    expect(s.tokens).toHaveLength(0);
  });
});

describe("POST /reset-password", () => {
  it("resets the password, bumps tokenVersion, consumes the token", async () => {
    const user = await seedUser({ tokenVersion: 2 });
    const s = await store();
    seedToken(s, user.id, "reset-token-1", "password_reset",
      new Date(Date.now() + 60 * 60 * 1000));
    const r = await call("POST", "/reset-password", {
      body: { token: "reset-token-1", password: "brand-new-pass" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.message).toMatch(/password has been reset/i);
    expect(await verifyPassword("brand-new-pass", s.users[0].passwordHash)).toBe(true);
    expect(await verifyPassword("correct-horse", s.users[0].passwordHash)).toBe(false);
    expect(s.users[0].tokenVersion).toBe(3);
    expect(s.tokens).toHaveLength(0);

    // Single-use: the same token cannot reset again.
    const replay = await call("POST", "/reset-password", {
      body: { token: "reset-token-1", password: "another-pass-1" },
    });
    expect(replay.statusCode).toBe(400);
  });

  it("rejects an expired token and consumes it", async () => {
    const user = await seedUser();
    const s = await store();
    seedToken(s, user.id, "stale-reset", "password_reset",
      new Date(Date.now() - 1000));
    const r = await call("POST", "/reset-password", {
      body: { token: "stale-reset", password: "brand-new-pass" },
    });
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toMatch(/invalid or has expired/);
    expect(s.tokens).toHaveLength(0);
    expect(await verifyPassword("correct-horse", s.users[0].passwordHash)).toBe(true);
  });

  it("rejects an unknown token and a too-short password", async () => {
    const unknown = await call("POST", "/reset-password", {
      body: { token: "no-such-token", password: "brand-new-pass" },
    });
    expect(unknown.statusCode).toBe(400);

    const user = await seedUser();
    const s = await store();
    seedToken(s, user.id, "reset-token-2", "password_reset",
      new Date(Date.now() + 60 * 60 * 1000));
    const short = await call("POST", "/reset-password", {
      body: { token: "reset-token-2", password: "short" },
    });
    expect(short.statusCode).toBe(400);
    expect(s.tokens).toHaveLength(1); // not consumed on validation failure
  });
});

describe("POST /change-password", () => {
  it("bumps tokenVersion, changes the hash, and re-issues THIS session", async () => {
    const user = await seedUser({ tokenVersion: 3 });
    const r = await call("POST", "/change-password", {
      user: { id: user.id, role: "user" },
      body: { currentPassword: "correct-horse", newPassword: "brand-new-pass" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.user.emailVerified).toBe(true);
    const s = await store();
    expect(s.users[0].tokenVersion).toBe(4);
    expect(await verifyPassword("brand-new-pass", s.users[0].passwordHash)).toBe(true);
    // The re-issued session carries the NEW version, so it keeps working.
    const session = await verifySession(r.cookies.mockmate_session);
    expect(session?.tokenVersion).toBe(4);
    expect(session?.userId).toBe(user.id);
  });

  it("rejects a wrong current password and bumps nothing", async () => {
    const user = await seedUser({ tokenVersion: 3 });
    const r = await call("POST", "/change-password", {
      user: { id: user.id, role: "user" },
      body: { currentPassword: "wrong-pass", newPassword: "brand-new-pass" },
    });
    expect(r.statusCode).toBe(400); // 400 so the client does not log out (fix 2026-11-29)
    expect(r.body.code).toBe("WRONG_PASSWORD");
    const s = await store();
    expect(s.users[0].tokenVersion).toBe(3);
    expect(await verifyPassword("correct-horse", s.users[0].passwordHash)).toBe(true);
  });

  it("requires authentication", async () => {
    const r = await call("POST", "/change-password", {
      body: { currentPassword: "correct-horse", newPassword: "brand-new-pass" },
    });
    expect(r.statusCode).toBe(401);
  });
});

describe("PATCH /profile", () => {
  it("updates the display name", async () => {
    const user = await seedUser({ name: "Old Name" });
    const r = await call("PATCH", "/profile", {
      user: { id: user.id, role: "user" },
      body: { name: "New Name" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.user.name).toBe("New Name");
    const s = await store();
    expect(s.users[0].name).toBe("New Name");
  });

  it("rejects a too-short name", async () => {
    const user = await seedUser();
    const r = await call("PATCH", "/profile", {
      user: { id: user.id, role: "user" },
      body: { name: "X" },
    });
    expect(r.statusCode).toBe(400);
  });
});

describe("DELETE /account", () => {
  it("deletes the user, audit-logs the deletion, clears the session", async () => {
    const user = await seedUser({ email: "bye@example.com" });
    const r = await call("DELETE", "/account", {
      user: { id: user.id, role: "user" },
      body: { password: "correct-horse" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const s = await store();
    expect(s.users).toHaveLength(0);
    expect(s.auditLogs).toHaveLength(1);
    expect(s.auditLogs[0].action).toBe("account.deleted");
    expect(s.auditLogs[0].targetType).toBe("user");
    expect(s.auditLogs[0].targetId).toBe(String(user.id));
    expect(s.auditLogs[0].metadata).toMatchObject({ email: "bye@example.com" });
    expect(r.clearedCookies).toContain("mockmate_session");
  });

  it("rejects a wrong password and deletes nothing", async () => {
    const user = await seedUser();
    const r = await call("DELETE", "/account", {
      user: { id: user.id, role: "user" },
      body: { password: "wrong-pass" },
    });
    expect(r.statusCode).toBe(400); // 400 so the client does not log out (fix 2026-11-29)
    expect(r.body.code).toBe("WRONG_PASSWORD");
    const s = await store();
    expect(s.users).toHaveLength(1);
    expect(s.auditLogs).toHaveLength(0);
  });

  it("requires authentication", async () => {
    const r = await call("DELETE", "/account", {
      body: { password: "correct-horse" },
    });
    expect(r.statusCode).toBe(401);
  });
});
