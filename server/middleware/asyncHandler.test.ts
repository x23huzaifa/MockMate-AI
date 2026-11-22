/**
 * Unit tests for asyncHandler's error mapping.
 *
 * A Gemini timeout/overload escaping a route must surface as a clean 503
 * Service Unavailable (never a crash, never a stack leak); anything else
 * stays a generic 500.
 *
 * Run: pnpm test
 */
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { asyncHandler } from "./asyncHandler.js";
import { AIQuotaExceededError, AIResponseError } from "../ai/errors.js";

function mockRes() {
  return {
    headersSent: false,
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
}

async function run(handler: ReturnType<typeof asyncHandler>) {
  const req = {} as unknown as Request;
  const res = mockRes() as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
  const next = vi.fn() as unknown as NextFunction;
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    handler(req, res, next);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return res;
  } finally {
    consoleSpy.mockRestore();
  }
}

describe("asyncHandler", () => {
  it("maps a Gemini quota error to 503", async () => {
    const res = await run(
      asyncHandler(async () => {
        throw new AIQuotaExceededError();
      })
    );
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining("rate limit") })
    );
  });

  it("maps a Gemini response error (timeout) to 503", async () => {
    const res = await run(
      asyncHandler(async () => {
        throw new AIResponseError("Gemini request timed out.");
      })
    );
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("keeps a generic error at 500 without leaking details", async () => {
    const res = await run(
      asyncHandler(async () => {
        throw new Error("boom with a secret");
      })
    );
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: "Internal server error.",
    });
  });
});
