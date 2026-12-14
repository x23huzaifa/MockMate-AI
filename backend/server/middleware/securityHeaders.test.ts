/**
 * Unit tests for server/middleware/securityHeaders.ts (Task 05, M-B4).
 *
 * - The three original headers are still set.
 * - CSP is present and same-origin only, with 'unsafe-inline' for both
 *   scripts and styles (required by the inline pre-paint script and
 *   inline styles in index.html — see the middleware's header comment).
 * - HSTS is sent in production only, never in dev/test.
 * - Permissions-Policy disables camera/geolocation/payment but NOT
 *   microphone (the app uses the browser mic via Web Speech).
 *
 * Run: pnpm test
 */
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { securityHeaders } from "./securityHeaders.js";

function run(nodeEnv: string | undefined) {
  const prev = process.env.NODE_ENV;
  if (nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = nodeEnv;
  try {
    const headers = new Map<string, string>();
    const req = {} as unknown as Request;
    const res = {
      setHeader: vi.fn((k: string, v: string) => {
        headers.set(k, v);
      }),
    } as unknown as Response;
    const next = vi.fn() as unknown as NextFunction;
    securityHeaders(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    return headers;
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
  }
}

describe("securityHeaders", () => {
  it("keeps the three original headers", () => {
    const h = run("test");
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("X-Frame-Options")).toBe("DENY");
    expect(h.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("sets a same-origin CSP with unsafe-inline for scripts and styles", () => {
    const h = run("test");
    const csp = h.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("http://");
    expect(csp).not.toContain("https://");
  });

  it("does NOT send HSTS outside production", () => {
    expect(run("test").has("Strict-Transport-Security")).toBe(false);
    expect(run("development").has("Strict-Transport-Security")).toBe(false);
    expect(run(undefined).has("Strict-Transport-Security")).toBe(false);
  });

  it("sends HSTS in production", () => {
    const h = run("production");
    expect(h.get("Strict-Transport-Security")).toContain("max-age=31536000");
  });

  it("disables camera/geolocation/payment but NOT microphone", () => {
    const h = run("test");
    const pp = h.get("Permissions-Policy") ?? "";
    expect(pp).toContain("camera=()");
    expect(pp).toContain("geolocation=()");
    expect(pp).toContain("payment=()");
    expect(pp).not.toContain("microphone");
  });
});
