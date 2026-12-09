/**
 * Wraps async Express route handlers. Unexpected errors are logged
 * server-side and mapped to a generic 500 JSON response — never leaked
 * to the client (no stack traces, no SQL, no secrets).
 *
 * Gemini timeout/overload escapes as a clean 503 Service Unavailable
 * instead of a crash or a 500: the AI provider is an upstream dependency,
 * and "temporarily unavailable, retry" is the honest status for it. (The
 * interview turn itself never reaches this path on an AI failure — the
 * evaluation service falls back to the template engine first. This mapping
 * covers AI errors escaping any other route, e.g. chat or CV analysis.)
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AIQuotaExceededError, AIResponseError } from "../ai/errors.js";

type AsyncRoute = (
  req: Request,
  res: Response,
  next: NextFunction
) => Promise<void>;

export function asyncHandler(fn: AsyncRoute): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch((err: unknown) => {
      console.error("[api] Unhandled route error:", err);
      if (!res.headersSent) {
        if (err instanceof AIQuotaExceededError) {
          res.status(503).json({
            error: "AI provider is busy (rate limit). Try again in a moment.",
          });
          return;
        }
        if (err instanceof AIResponseError) {
          res.status(503).json({
            error:
              "AI provider is temporarily unavailable. Try again in a moment.",
          });
          return;
        }
        res.status(500).json({ error: "Internal server error." });
      }
    });
  };
}
