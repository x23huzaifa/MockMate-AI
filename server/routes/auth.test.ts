/**
 * Tests for the auth routes (server/routes/auth.ts) — Task 05 H-5 / M-B11.
 *
 * The DB is faked (server/routes/fakeDbHelper.ts — in-memory store, no
 * MySQL), requireAuth is a test double reading req.__testUser, and the
 * SMTP-dependent email functions are mocked while the real token
 * helpers (generateEmailToken / hashToken) still run.
 *
 * What IS real: the router, neutral-register logic, verification
 * checks, token expiry/consumption, bcrypt password checks, jose
 * session signing, and the rate limiters (reset in beforeEach).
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

import { REGISTER_AUTO_VERIFIED_MESSAGE, REGISTER_MESSAGE } from "./auth.js";
import router from "./auth.js";
import { hashToken } from "../lib/email.js";
import { hashPassword } from "../lib/password.js";
import {
  authIdentifierLimiter,
  authLimiter,
} from "../lib/rateLimit.js";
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

// Express 5's Router type no longer declares `.handle` (it exists at
// runtime), so call it through this narrow test-only interface instead
// of weakening the router's type in application code.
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
  authIdentifierLimiter.reset();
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

describe("POST /register — neutral response (M-B11)", () => {
  it("creates an UNVERIFIED account, sends a verification email, sets no session", async () => {
    const r = await call("POST", "/register", {
      body: { name: "New User", email: "new@example.com", password: "correct-horse" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body).toEqual({ message: REGISTER_MESSAGE });
    expect(r.cookies).toEqual({});

    const s = await store();
    expect(s.users).toHaveLength(1);
    expect(s.users[0].emailVerifiedAt).toBeNull();
    // A verification token was stored (hashed, never the raw token).
    expect(s.tokens).toHaveLength(1);
    expect(s.tokens[0].purpose).toBe("email_verification");
    expect(s.tokens[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail.mock.calls[0][0]).toBe("new@example.com");
  });

  it("returns the SAME 201 message for an already-registered email (no 409)", async () => {
    await seedUser({ email: "taken@example.com" });
    const r = await call("POST", "/register", {
      body: { name: "Someone Else", email: "taken@example.com", password: "correct-horse" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body).toEqual({ message: REGISTER_MESSAGE });

    const s = await store();
    expect(s.users).toHaveLength(1); // no duplicate created
    // Security notice to the existing user, not a verification email.
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail.mock.calls[0][0]).toBe("taken@example.com");
    expect(String(mockSendMail.mock.calls[0][1])).toMatch(/tried to register/);
  });

  it("sends nothing for an existing email when SMTP is unconfigured — same 201, auto-verified message", async () => {
    mockIsEmailConfigured.mockReturnValue(false);
    await seedUser({ email: "taken@example.com" });
    const r = await call("POST", "/register", {
      body: { name: "Someone Else", email: "taken@example.com", password: "correct-horse" },
    });
    expect(r.statusCode).toBe(201);
    // Same message a fresh registration gets in this state (M-B11) —
    // E-10: without SMTP the reply is the auto-verified one, not
    // "Check your email…", and no email is sent to anyone.
    expect(r.body).toEqual({ message: REGISTER_AUTO_VERIFIED_MESSAGE });
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("E-10 (option a): auto-verifies a fresh account when SMTP is unconfigured, and the account can log in", async () => {
    mockIsEmailConfigured.mockReturnValue(false);
    const r = await call("POST", "/register", {
      body: { name: "New User", email: "new@example.com", password: "correct-horse" },
    });
    expect(r.statusCode).toBe(201);
    expect(r.body).toEqual({ message: REGISTER_AUTO_VERIFIED_MESSAGE });
    expect(r.cookies).toEqual({});

    const s = await store();
    expect(s.users).toHaveLength(1);
    expect(s.users[0].emailVerifiedAt).not.toBeNull();
    // No verification token is created and no email is attempted.
    expect(s.tokens).toHaveLength(0);
    expect(mockSendMail).not.toHaveBeenCalled();

    // The whole point: the new account can sign in immediately.
    const login = await call("POST", "/login", {
      body: { email: "new@example.com", password: "correct-horse" },
    });
    expect(login.statusCode).toBe(200);
    expect(login.body.user.emailVerified).toBe(true);
    expect(typeof login.cookies.mockmate_session).toBe("string");
  });
});

describe("POST /login — unverified accounts are blocked (H-5)", () => {
  it("lets a verified user in and sets a session cookie", async () => {
    await seedUser({ email: "verified@example.com" });
    const r = await call("POST", "/login", {
      body: { email: "verified@example.com", password: "correct-horse" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.user.email).toBe("verified@example.com");
    expect(r.body.user.emailVerified).toBe(true);
    expect(typeof r.cookies.mockmate_session).toBe("string");
  });

  it("blocks an unverified user with 403 + EMAIL_NOT_VERIFIED, no session", async () => {
    await seedUser({ email: "unverified@example.com", emailVerifiedAt: null });
    const r = await call("POST", "/login", {
      body: { email: "unverified@example.com", password: "correct-horse" },
    });
    expect(r.statusCode).toBe(403);
    expect(r.body.code).toBe("EMAIL_NOT_VERIFIED");
    expect(r.body.error).toMatch(/verify your email/i);
    expect(r.cookies).toEqual({});
  });

  it("still returns the generic 401 for a wrong password", async () => {
    await seedUser({ email: "verified@example.com" });
    const r = await call("POST", "/login", {
      body: { email: "verified@example.com", password: "wrong-password" },
    });
    expect(r.statusCode).toBe(401);
    expect(r.body.error).toBe("Invalid email or password.");
  });
});

describe("POST /verify-email", () => {
  it("verifies the account and consumes the token (single-use)", async () => {
    const user = await seedUser({ emailVerifiedAt: null });
    const s = await store();
    s.tokens.push({
      id: s.nextTokenId++,
      userId: user.id,
      tokenHash: hashToken("verify-token-123"),
      purpose: "email_verification",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
    });
    const r = await call("POST", "/verify-email", {
      body: { token: "verify-token-123" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.message).toMatch(/verified/i);
    expect(s.users[0].emailVerifiedAt).not.toBeNull();
    expect(s.tokens).toHaveLength(0);

    // Replaying the same token now fails.
    const replay = await call("POST", "/verify-email", {
      body: { token: "verify-token-123" },
    });
    expect(replay.statusCode).toBe(400);
  });

  it("rejects an expired token and consumes it", async () => {
    const user = await seedUser({ emailVerifiedAt: null });
    const s = await store();
    s.tokens.push({
      id: s.nextTokenId++,
      userId: user.id,
      tokenHash: hashToken("stale-token"),
      purpose: "email_verification",
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(),
    });
    const r = await call("POST", "/verify-email", {
      body: { token: "stale-token" },
    });
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toMatch(/invalid or has expired/);
    expect(s.tokens).toHaveLength(0);
    expect(s.users[0].emailVerifiedAt).toBeNull();
  });

  it("rejects an unknown token with the same generic 400", async () => {
    const r = await call("POST", "/verify-email", {
      body: { token: "no-such-token" },
    });
    expect(r.statusCode).toBe(400);
  });
});

describe("POST /resend-verification", () => {
  it("answers 503 when SMTP is unconfigured", async () => {
    mockIsEmailConfigured.mockReturnValue(false);
    const r = await call("POST", "/resend-verification", {
      body: { email: "anyone@example.com" },
    });
    expect(r.statusCode).toBe(503);
    expect(r.body.error).toMatch(/Email is not configured/);
  });

  it("sends a new link to an unverified account", async () => {
    await seedUser({ email: "waiting@example.com", emailVerifiedAt: null });
    const r = await call("POST", "/resend-verification", {
      body: { email: "waiting@example.com" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.message).toMatch(/verification link has been sent/);
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    const s = await store();
    expect(s.tokens).toHaveLength(1);
    expect(s.tokens[0].purpose).toBe("email_verification");
  });

  it("returns the SAME 200 for unknown emails and verified accounts (no probing)", async () => {
    const unknown = await call("POST", "/resend-verification", {
      body: { email: "ghost@example.com" },
    });
    expect(unknown.statusCode).toBe(200);
    expect(unknown.body.message).toMatch(/verification link has been sent/);
    expect(mockSendMail).not.toHaveBeenCalled();

    await seedUser({ email: "done@example.com" }); // verified
    const verified = await call("POST", "/resend-verification", {
      body: { email: "done@example.com" },
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.body).toEqual(unknown.body);
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("E-10 (option a): an already-verified account gets the neutral 200 even when SMTP is unconfigured (no confusing 503)", async () => {
    mockIsEmailConfigured.mockReturnValue(false);
    await seedUser({ email: "done@example.com" }); // verified
    const verified = await call("POST", "/resend-verification", {
      body: { email: "done@example.com" },
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.body.message).toMatch(/verification link has been sent/);
    expect(mockSendMail).not.toHaveBeenCalled();

    // Unknown emails still get the 503 in this state — only a verified
    // account is answered early, and with the same neutral body.
    const unknown = await call("POST", "/resend-verification", {
      body: { email: "ghost@example.com" },
    });
    expect(unknown.statusCode).toBe(503);
    expect(unknown.body.error).toMatch(/Email is not configured/);
    expect(verified.body).toEqual({
      message:
        "If an unverified account exists for that email, a new verification link has been sent.",
    });
  });
});
