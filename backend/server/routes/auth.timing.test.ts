/**
 * Register timing leak (QA P2, 2026-11-29): an already-registered email
 * must cost the same bcrypt work as a new one, so the response time does
 * not reveal which emails have accounts.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../drizzle/db.js", async () => {
  const { createFakeDb } = await import("./fakeDbHelper.js");
  return createFakeDb();
});
vi.mock("../middleware/requireAuth.js", () => ({ requireAuth: (_q: any, _r: any, next: any) => next() }));
vi.mock("../lib/email.js", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  isEmailConfigured: () => false,
  sendMail: async () => {},
}));
const hashCalls = vi.fn();
vi.mock("../lib/password.js", async (orig) => {
  const real = (await orig()) as Record<string, any>;
  return {
    ...real,
    hashPassword: async (p: string) => {
      hashCalls(p);
      return real.hashPassword(p);
    },
  };
});

import router from "./auth.js";
import { authIdentifierLimiter, authLimiter } from "../lib/rateLimit.js";

function register(email: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const r: any = {
      statusCode: 200,
      status(c: number) { r.statusCode = c; return r; },
      json(o: any) { r.body = o; resolve(r); return r; },
      set() { return r; },
      cookie() { return r; },
      clearCookie() { return r; },
    };
    (router as any).handle(
      { method: "POST", url: "/register", params: {}, query: {}, cookies: {}, headers: {}, ip: "127.0.0.1", protocol: "http", get: () => "localhost:3100",
        body: { name: "Test User", email, password: "correct-horse-battery" } },
      r,
      (err: any) => (err ? reject(err) : resolve(r))
    );
  });
}

describe("register: duplicate email does the same bcrypt work", () => {
  it("hashes once for a new email AND once for an existing one", async () => {
    authLimiter.reset?.();
    authIdentifierLimiter.reset?.();
    expect((await register("dup@example.com")).statusCode).toBe(201);
    expect(hashCalls).toHaveBeenCalledTimes(1);
    const again = await register("dup@example.com");
    expect(again.statusCode).toBe(201);
    expect(hashCalls).toHaveBeenCalledTimes(2);
  });
});
