/**
 * Unit tests for server/middleware/errorHandler.ts (Task 05, M-B14).
 *
 * - Any escaping error becomes a generic 500 JSON response — no stack
 *   trace, no SQL text, no library internals in the body.
 * - The error is still logged server-side (console.error) for operators.
 * - When headers were already sent, it delegates to next(err) instead
 *   of trying to send a second response.
 *
 * Run: pnpm test
 */
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "./errorHandler.js";

function run(err: unknown, headersSent: boolean) {
  const req = {} as unknown as Request;
  const res = {
    headersSent,
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
  const next = vi.fn() as unknown as NextFunction;
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    errorHandler(err, req, res, next);
    return { res, next: next as unknown as ReturnType<typeof vi.fn>, consoleSpy };
  } finally {
    // Keep the spy alive for assertions; restore in the test.
  }
}

describe("errorHandler", () => {
  it("returns generic 500 JSON and never leaks the error", () => {
    const err = new Error(
      "SELECT * FROM users WHERE passwordHash = 'secret'; at /srv/x.js:12:3"
    );
    const { res, consoleSpy } = run(err, false);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: "Internal server error.",
    });
    const body = JSON.stringify(res.json.mock.calls[0][0]);
    expect(body).not.toContain("SELECT");
    expect(body).not.toContain("secret");
    expect(body).not.toContain("/srv/x.js");
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it("handles non-Error thrown values the same way", () => {
    const { res, consoleSpy } = run("string failure", false);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: "Internal server error.",
    });
    consoleSpy.mockRestore();
  });

  it("delegates to next(err) when headers were already sent", () => {
    const err = new Error("too late");
    const { res, next, consoleSpy } = run(err, true);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(err);
    consoleSpy.mockRestore();
  });
});
