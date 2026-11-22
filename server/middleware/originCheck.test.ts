/**
 * Unit tests for server/middleware/originCheck.ts (Task 05, M-B5).
 *
 * The middleware is exercised directly with mock req/res/next (no HTTP
 * server, no supertest in this repo):
 * - safe methods always pass, whatever the headers say
 * - state-changing requests with no Origin/Referer pass (curl, API clients)
 * - matching Origin passes; mismatched Origin → 403
 * - Referer is checked only when Origin is absent
 * - unparseable Origin fails closed (403)
 *
 * Run: pnpm test
 */
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { originCheck } from "./originCheck.js";

function run(opts: {
  method: string;
  host?: string;
  origin?: string;
  referer?: string;
}) {
  const headers: Record<string, string> = {};
  if (opts.host) headers.host = opts.host;
  if (opts.origin !== undefined) headers.origin = opts.origin;
  if (opts.referer !== undefined) headers.referer = opts.referer;
  const req = {
    method: opts.method,
    headers,
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(c: number) {
      res.statusCode = c;
      return res;
    },
    json(o: unknown) {
      res.body = o;
      return res;
    },
  } as unknown as Response & { statusCode: number; body: unknown };
  const next = vi.fn() as unknown as NextFunction;
  originCheck(req, res, next);
  return { res, next: next as unknown as ReturnType<typeof vi.fn> };
}

describe("originCheck", () => {
  it("lets safe methods through regardless of Origin", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const { res, next } = run({
        method,
        host: "localhost:3100",
        origin: "https://evil.example.com",
      });
      expect(next).toHaveBeenCalledOnce();
      expect(res.statusCode).toBe(200);
    }
  });

  it("lets header-less state-changing requests through (curl/API clients)", () => {
    const { next } = run({ method: "POST", host: "localhost:3100" });
    expect(next).toHaveBeenCalledOnce();
  });

  it("lets a matching Origin through", () => {
    const { next } = run({
      method: "POST",
      host: "localhost:3100",
      origin: "http://localhost:3100",
    });
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects a mismatched Origin with 403", () => {
    const { res, next } = run({
      method: "POST",
      host: "localhost:3100",
      origin: "https://evil.example.com",
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual(
      expect.objectContaining({ error: expect.stringContaining("origin") })
    );
  });

  it("rejects mismatched Origin on PUT/PATCH/DELETE too", () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const { res, next } = run({
        method,
        host: "app.example.com",
        origin: "https://evil.example.com",
      });
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
    }
  });

  it("checks Referer when Origin is absent", () => {
    const ok = run({
      method: "POST",
      host: "localhost:3100",
      referer: "http://localhost:3100/cvs",
    });
    expect(ok.next).toHaveBeenCalledOnce();

    const bad = run({
      method: "POST",
      host: "localhost:3100",
      referer: "https://evil.example.com/steal",
    });
    expect(bad.next).not.toHaveBeenCalled();
    expect(bad.res.statusCode).toBe(403);
  });

  it("prefers Origin over Referer when both are present", () => {
    // Matching Origin wins even with a mismatched Referer.
    const { next } = run({
      method: "POST",
      host: "localhost:3100",
      origin: "http://localhost:3100",
      referer: "https://evil.example.com/",
    });
    expect(next).toHaveBeenCalledOnce();
  });

  it("fails closed on an unparseable Origin", () => {
    const { res, next } = run({
      method: "POST",
      host: "localhost:3100",
      origin: "not a url :::",
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });
});
