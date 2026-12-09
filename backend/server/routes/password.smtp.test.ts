/**
 * SMTP-not-set tests (fix 2026-11-29) for forgot-password and
 * resend-verification. Without SMTP the server must print the link in
 * the terminal, reply emailConfigured: false, and still give the SAME
 * reply for every email address (no account probing).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../drizzle/db.js", async () => {
  const { createFakeDb } = await import("./fakeDbHelper.js");
  return createFakeDb();
});

vi.mock("../middleware/requireAuth.js", () => ({
  requireAuth: (_req: any, res: any) => res.status(401).json({ error: "Unauthorized" }),
}));

const mockSendMail = vi.fn(async (..._args: unknown[]): Promise<void> => {});
vi.mock("../lib/email.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  return {
    ...orig,
    isEmailConfigured: () => false,
    sendMail: (...args: unknown[]) => mockSendMail(...args),
  };
});

import passwordRouter, { FORGOT_NO_SMTP_MESSAGE } from "./password.js";
import authRouter, { RESEND_NO_SMTP_MESSAGE } from "./auth.js";
import { hashToken } from "../lib/email.js";
import { hashPassword } from "../lib/password.js";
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

function call(router: unknown, method: string, url: string, opts: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const r = res();
    const originalJson = r.json.bind(r);
    r.json = (o: any) => {
      originalJson(o);
      resolve(r);
      return r;
    };
    (router as RouterWithHandle).handle(
      req(method, url, opts),
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

let logSpy: ReturnType<typeof vi.spyOn>;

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
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  logSpy.mockRestore();
});

async function seedUser(overrides: Record<string, any> = {}): Promise<any> {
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

/** All console.log lines joined, to look for the printed link. */
function printed(): string {
  return logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
}

/** Pulls the raw token out of the printed link. */
function printedToken(path: string): string | null {
  const m = printed().match(new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`));
  return m ? m[1] : null;
}

describe("POST /forgot-password without SMTP", () => {
  it("prints a working reset link in the terminal for an existing account", async () => {
    await seedUser();
    const r = await call(passwordRouter, "POST", "/forgot-password", {
      body: { email: "test@example.com" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ message: FORGOT_NO_SMTP_MESSAGE, emailConfigured: false });
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(printed()).toMatch(/\[email\] SMTP not set — password reset link for test@example\.com: http:\/\/localhost:\d+\/reset-password\?token=/);
    const token = printedToken("/reset-password");
    expect(token).not.toBeNull();
    const s = await store();
    expect(s.tokens).toHaveLength(1);
    expect(s.tokens[0].purpose).toBe("password_reset");
    expect(s.tokens[0].tokenHash).toBe(hashToken(token as string));
  });

  it("gives the SAME reply for an unknown email and prints no link", async () => {
    await seedUser();
    const known = await call(passwordRouter, "POST", "/forgot-password", {
      body: { email: "test@example.com" },
    });
    logSpy.mockClear();
    const unknown = await call(passwordRouter, "POST", "/forgot-password", {
      body: { email: "ghost@example.com" },
    });
    expect(unknown.statusCode).toBe(known.statusCode);
    expect(unknown.body).toEqual(known.body);
    expect(printedToken("/reset-password")).toBeNull();
    expect(printed()).toMatch(/no account uses this email/);
  });
});

describe("POST /resend-verification without SMTP", () => {
  it("prints a verification link for an unverified account", async () => {
    await seedUser({ email: "waiting@example.com", emailVerifiedAt: null });
    const r = await call(authRouter, "POST", "/resend-verification", {
      body: { email: "waiting@example.com" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ message: RESEND_NO_SMTP_MESSAGE, emailConfigured: false });
    expect(mockSendMail).not.toHaveBeenCalled();
    const token = printedToken("/verify-email");
    expect(token).not.toBeNull();
    const s = await store();
    expect(s.tokens).toHaveLength(1);
    expect(s.tokens[0].purpose).toBe("email_verification");
    expect(s.tokens[0].tokenHash).toBe(hashToken(token as string));
  });

  it("the printed link really verifies the account", async () => {
    const user = await seedUser({ email: "waiting@example.com", emailVerifiedAt: null });
    await call(authRouter, "POST", "/resend-verification", {
      body: { email: "waiting@example.com" },
    });
    const token = printedToken("/verify-email");
    const v = await call(authRouter, "POST", "/verify-email", { body: { token } });
    expect(v.statusCode).toBe(200);
    const s = await store();
    expect(s.users.find((u: any) => u.id === user.id)?.emailVerifiedAt).not.toBeNull();
  });

  it("same reply for unknown, verified and unverified emails (no probing)", async () => {
    await seedUser({ email: "done@example.com" });
    await seedUser({ email: "waiting@example.com", emailVerifiedAt: null });
    const bodies = [];
    for (const email of ["ghost@example.com", "done@example.com", "waiting@example.com"]) {
      const r = await call(authRouter, "POST", "/resend-verification", { body: { email } });
      expect(r.statusCode).toBe(200);
      bodies.push(r.body);
    }
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
  });
});
