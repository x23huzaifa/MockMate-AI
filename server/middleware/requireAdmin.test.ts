/**
 * Tests for the admin guard (requireAdmin + isAdminRole).
 *
 * Task 08 (H-1): requireAuth now loads the CURRENT user from the
 * database and checks tokenVersion, so these tests mock drizzle/db with
 * a controllable in-memory row set (vi.hoisted state) instead of a real
 * database. The mock returns exactly the columns requireAuth selects
 * (id, role, tokenVersion).
 *
 * env.ts validates required variables AT IMPORT TIME, so throwaway test
 * secrets are set BEFORE the dynamic imports below — same pattern as
 * server/lib/auth.test.ts.
 *
 * Run: pnpm test
 */
import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";

process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!";
process.env.DATABASE_URL = "mysql://root:@localhost:3306/test_db";

const mockDbState = vi.hoisted(() => ({
  rows: [] as Array<{ id: number; role: string; tokenVersion: number }>,
  throwError: false,
}));

vi.mock("../../drizzle/db.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            if (mockDbState.throwError) throw new Error("db down");
            return mockDbState.rows;
          },
        }),
      }),
    }),
  },
}));

const { requireAdmin, isAdminRole } = await import("./requireAdmin.js");
const { SESSION_COOKIE, signSession } = await import("../lib/auth.js");

function mockReq(token?: string): Request {
  return { cookies: token ? { [SESSION_COOKIE]: token } : {} } as Request;
}

function mockRes(): { res: Response; seen: { code: number; body: unknown } } {
  const seen = { code: 0, body: null as unknown };
  const res = {
    status(code: number) {
      seen.code = code;
      return res;
    },
    json(body: unknown) {
      seen.body = body;
      return res;
    },
  };
  return { res: res as unknown as Response, seen };
}

function setDbUser(user: { id: number; role: string; tokenVersion: number }) {
  mockDbState.rows = [user];
  mockDbState.throwError = false;
}

describe("isAdminRole", () => {
  it("true only for the exact 'admin' role", () => {
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("user")).toBe(false);
    expect(isAdminRole("Admin")).toBe(false);
    expect(isAdminRole("")).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
    expect(isAdminRole(null)).toBe(false);
  });
});

describe("requireAdmin middleware", () => {
  it("401 when there is no session cookie", async () => {
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(), res, next as NextFunction);
    expect(seen.code).toBe(401);
    expect(seen.body).toEqual({ error: "Unauthorized" });
    expect(next).not.toHaveBeenCalled();
  });

  it("403 { error: 'Forbidden' } for a signed-in non-admin", async () => {
    setDbUser({ id: 7, role: "user", tokenVersion: 0 });
    const token = await signSession({ userId: 7, role: "user" });
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(token), res, next as NextFunction);
    expect(seen.code).toBe(403);
    expect(seen.body).toEqual({ error: "Forbidden" });
    expect(next).not.toHaveBeenCalled();
  });

  it("calls next() for a signed-in admin whose DB role is admin", async () => {
    setDbUser({ id: 1, role: "admin", tokenVersion: 0 });
    const token = await signSession({ userId: 1, role: "admin" });
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(token), res, next as NextFunction);
    expect(next).toHaveBeenCalledTimes(1);
    expect(seen.code).toBe(0); // no error response written
  });

  it("401 for a tampered token", async () => {
    setDbUser({ id: 1, role: "admin", tokenVersion: 0 });
    const token = await signSession({ userId: 1, role: "admin" });
    // Flip a middle character: the last base64url character's low bits
    // are padding and flipping it may not change the decoded signature.
    const mid = Math.floor(token.length / 2);
    const tampered =
      token.slice(0, mid) +
      (token[mid] === "a" ? "b" : "a") +
      token.slice(mid + 1);
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(tampered), res, next as NextFunction);
    expect(seen.code).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("403 for a demoted admin: DB role wins over the JWT role claim", async () => {
    // Token still carries role "admin", but the database says "user"
    // (demoted after the token was issued). The old token must not
    // restore admin access.
    setDbUser({ id: 1, role: "user", tokenVersion: 0 });
    const token = await signSession({ userId: 1, role: "admin" });
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(token), res, next as NextFunction);
    expect(seen.code).toBe(403);
    expect(seen.body).toEqual({ error: "Forbidden" });
    expect(next).not.toHaveBeenCalled();
  });

  it("401 when the tokenVersion no longer matches the database", async () => {
    // Token issued at version 0; the column was bumped to 1 (e.g. by a
    // role change), so every old token is revoked.
    setDbUser({ id: 1, role: "admin", tokenVersion: 1 });
    const token = await signSession({
      userId: 1,
      role: "admin",
      tokenVersion: 0,
    });
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(token), res, next as NextFunction);
    expect(seen.code).toBe(401);
    expect(seen.body).toEqual({ error: "Unauthorized" });
    expect(next).not.toHaveBeenCalled();
  });

  it("401 when the user no longer exists in the database", async () => {
    mockDbState.rows = [];
    mockDbState.throwError = false;
    const token = await signSession({ userId: 99, role: "admin" });
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(token), res, next as NextFunction);
    expect(seen.code).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("401 (fail-closed) when the database cannot be checked", async () => {
    mockDbState.rows = [];
    mockDbState.throwError = true;
    const token = await signSession({ userId: 1, role: "admin" });
    const { res, seen } = mockRes();
    const next = vi.fn();
    await requireAdmin(mockReq(token), res, next as NextFunction);
    expect(seen.code).toBe(401);
    expect(next).not.toHaveBeenCalled();
    mockDbState.throwError = false;
  });
});
